/** Order placement, tracking and cancellation. `userId` must come from authentication. */
import { randomBytes } from "node:crypto";
import { SECOND_APPROVAL_ABOVE } from "@/domain/rules";
import { CommerceError, type ErrorCode } from "./errors";
import { sha256 } from "./hash";
import { evaluate } from "./service";
import type { CommerceStore, OrderRow, StoredPreview } from "./store";

const REFUSALS: Partial<Record<ErrorCode, string>> = {
  INVALID_CONFIRMATION: "Unknown confirmation_id. Call preview_order and use the id it returns.",
  CONFIRMATION_USED: "This confirmation_id has already been used.",
  CONFIRMATION_EXPIRED: "This confirmation_id has expired. Call preview_order again.",
  CONFIRMATION_REJECTED: "The user declined this order. Nothing was placed.",
  CART_CHANGED: "The cart or profile changed since the preview. Call preview_order again.",
  PRICE_CHANGED: "Prices changed since the preview. Call preview_order again.",
  APPROVAL_REQUIRED: `Orders above Rs ${SECOND_APPROVAL_ABOVE} need a second confirmation.`,
  APPROVAL_CANCELLED: "The approval question was dismissed. Nothing was placed.",
  SECOND_CONFIRMATION_INVALID: "That second_confirmation_id is not valid for this order. Call place_order without it to get a new one.",
};
const refuse = (code: ErrorCode, details?: unknown) => new CommerceError(code, REFUSALS[code] ?? "The order was refused.", details);

/**
 * How consent reaches the server.
 *  client: the MCP client asked the person (elicitation); `answer` is what it sent back.
 *  tool:   the client cannot ask, so only tool arguments exist. These are NOT proof a person agreed.
 */
export type Consent =
  | { channel: "client"; declined?: boolean; answer?: { step: 1 | 2; action: "accept" | "decline" | "cancel"; approve: boolean } }
  | { channel: "tool"; declined?: boolean; secondConfirmationId?: string };

/** The person still has to be asked: question 1, or question 2 for orders above the threshold. */
export interface Ask {
  step: 1 | 2;
  total: number;
  preview: StoredPreview["snapshot"];
}

/** An unused, unexpired preview belonging to this user. */
async function openPreview(store: CommerceStore, userId: string, confirmationId: string, now: Date) {
  const preview = await store.findPreview(userId, sha256(confirmationId));
  if (!preview) throw refuse("INVALID_CONFIRMATION");
  if (preview.rejected_at) throw refuse("CONFIRMATION_REJECTED");
  if (preview.consumed_at) {
    throw refuse("CONFIRMATION_USED", { order_id: await store.orderIdForPreview(userId, preview.id) });
  }
  if (Date.parse(preview.expires_at) <= now.getTime()) throw refuse("CONFIRMATION_EXPIRED");
  return preview;
}

/** Every rule again, on the cart as it is now. Returns the profile it was checked against. */
async function revalidate(store: CommerceStore, userId: string, preview: StoredPreview, now: Date) {
  const cart = await store.getCart(userId);
  if (cart.id !== preview.cart_id || cart.version !== preview.cart_version) throw refuse("CART_CHANGED");

  // Read the profile before evaluating: the database compares against this copy.
  const profile = await store.getProfile(userId);
  const e = await evaluate(store, userId, cart, now); // diet, allergens, budget, opening hours
  const issues = [...e.issues];
  if (preview.snapshot.address.city !== e.restaurant?.city) {
    issues.push({ code: "OUT_OF_CITY", message: "The restaurant does not deliver to this address." });
  }
  if (issues.length) throw new CommerceError("CART_NOT_ORDERABLE", "The cart cannot be ordered.", { issues });
  if (e.total !== preview.total) throw refuse("PRICE_CHANGED");
  return profile;
}

/**
 * Needs the single-use id from preview_order, and whatever consent the channel can give.
 * The database repeats the state and approval checks under row locks.
 */
export async function placeOrder(
  store: CommerceStore,
  userId: string,
  confirmationId: string,
  now: Date,
  consent: Consent,
): Promise<{ order: Awaited<ReturnType<typeof trackOrder>> } | { ask: Ask }> {
  const preview = await openPreview(store, userId, confirmationId, now);
  const decline = async () => {
    await store.rejectPreview(userId, preview.id, now);
    return refuse("CONFIRMATION_REJECTED");
  };
  // Saying no is always honoured, whatever the state of the cart.
  if (consent.declined) throw await decline();

  const profile = await revalidate(store, userId, preview, now);
  const high = preview.total > SECOND_APPROVAL_ABOVE;

  if (consent.channel === "client") {
    const needed = high ? 2 : 1;
    let approvals = preview.approvals;
    const { answer } = consent;
    // Only an answer to the question that is actually outstanding counts.
    if (answer && answer.step === approvals + 1) {
      if (answer.action === "cancel") throw refuse("APPROVAL_CANCELLED");
      if (answer.action === "decline" || !answer.approve) throw await decline();
      approvals = answer.step;
      await store.recordApprovals(userId, preview.id, answer.step);
    }
    if (approvals < needed) {
      return { ask: { step: (approvals + 1) as 1 | 2, total: preview.total, preview: preview.snapshot } satisfies Ask };
    }
  } else if (high && preview.approvals < 2) {
    if (!consent.secondConfirmationId) {
      const second = randomBytes(32).toString("base64url");
      await store.setSecondConfirmation(userId, preview.id, sha256(second));
      throw new CommerceError(
        "SECOND_CONFIRMATION_REQUIRED",
        `Not placed. The total is Rs ${preview.total}, above Rs ${SECOND_APPROVAL_ABOVE}. Ask the user AGAIN. ` +
          "If they agree, call place_order with both ids; if not, with user_declined: true.",
        { second_confirmation_id: second, total: preview.total, expires_at: new Date(preview.expires_at).toISOString() },
      );
    }
    if (!(await store.redeemSecondConfirmation(userId, preview.id, sha256(consent.secondConfirmationId)))) {
      throw refuse("SECOND_CONFIRMATION_INVALID");
    }
  }

  const result = await store.placeOrder(userId, preview.id, profile, SECOND_APPROVAL_ABOVE, now);
  if (result.code !== "OK") throw refuse(result.code as ErrorCode);
  return { order: await trackOrder(store, userId, result.order_id, now) };
}

export type OrderStatus = "placed" | "preparing" | "out_for_delivery" | "delivered" | "cancelled";

/** There is no kitchen or rider feed: status is SIMULATED from the time since the order was placed. */
export function orderStatus(order: Pick<OrderRow, "placed_at" | "eta_minutes" | "cancelled_at">, prepMinutes: number, now: Date): OrderStatus {
  if (order.cancelled_at) return "cancelled";
  const minutes = (now.getTime() - Date.parse(order.placed_at)) / 60_000;
  if (minutes >= order.eta_minutes) return "delivered";
  if (minutes >= prepMinutes) return "out_for_delivery";
  return minutes >= 2 ? "preparing" : "placed";
}

/** Cancelling is allowed until the food leaves the restaurant. */
const cancellable = (s: OrderStatus) => s === "placed" || s === "preparing";

function view(order: OrderRow, now: Date) {
  const status = orderStatus(order, Math.max(0, ...order.order_items.map((i) => i.dishes.prep_minutes)), now);
  return {
    order_id: order.id,
    status,
    status_is_simulated: true,
    can_cancel: cancellable(status),
    restaurant: { id: order.restaurant_id, name: order.restaurants.name },
    items: [...order.order_items]
      .sort((a, b) => a.dish_id.localeCompare(b.dish_id))
      .map(({ dish_id, name, unit_price, quantity }) => ({ dish_id, name, unit_price, quantity, line_total: unit_price * quantity })),
    total: order.total,
    eta_minutes: order.eta_minutes,
    placed_at: new Date(order.placed_at).toISOString(),
    estimated_delivery_at: new Date(Date.parse(order.placed_at) + order.eta_minutes * 60_000).toISOString(),
    cancelled_at: order.cancelled_at && new Date(order.cancelled_at).toISOString(),
  };
}

export async function trackOrder(store: CommerceStore, userId: string, orderId: string | undefined, now: Date) {
  const order = await store.getOrder(userId, orderId);
  // Another user's order looks exactly like a missing one.
  if (!order) throw new CommerceError("NOT_FOUND", orderId ? "No such order." : "You have no orders yet.");
  return view(order, now);
}

export async function cancelOrder(store: CommerceStore, userId: string, orderId: string, now: Date) {
  const order = await trackOrder(store, userId, orderId, now);
  if (!order.can_cancel) {
    throw new CommerceError("CANNOT_CANCEL", `The order is ${order.status.replaceAll("_", " ")} and cannot be cancelled.`);
  }
  if (!(await store.cancelOrder(userId, orderId, now))) throw new CommerceError("CANNOT_CANCEL", "The order is already cancelled.");
  return trackOrder(store, userId, orderId, now);
}
