/** Commerce use cases. `userId` must come from authentication, never from request input. */
import { randomBytes } from "node:crypto";
import { CART_QUANTITY_MAX } from "@/domain/constants";
import { etaMinutes, type Point } from "@/domain/eta";
import { isOpenNow } from "@/domain/hours";
import { SECOND_APPROVAL_ABOVE, dishViolations, subtotal, tighten, type Constraints } from "@/domain/rules";
import { CommerceError } from "./errors";
import { sha256 } from "./hash";
import { addItemSchema, type AddItemInput, type Profile, type SearchInput } from "./schemas";
import type { CartConstraints, CartRow, CommerceStore, Dish, Restaurant } from "./store";

export const PREVIEW_TTL_MS = 5 * 60_000;

const fromProfile = (p: Profile): Partial<Constraints> => ({ diet: p.diet, excludeAllergens: p.allergens, maxTotal: p.budget });
const fromInput = (c: CartConstraints = {}): Partial<Constraints> => ({
  diet: c.diet ?? null,
  excludeAllergens: c.exclude_allergens ?? [],
  maxTotal: c.max_total ?? null,
});
const toStored = (c: Constraints): CartConstraints => ({
  ...(c.diet && { diet: c.diet }),
  ...(c.excludeAllergens.length && { exclude_allergens: c.excludeAllergens }),
  ...(c.maxTotal !== null && { max_total: c.maxTotal }),
});

export async function location(store: CommerceStore, userId: string): Promise<(Point & { city: string }) | null> {
  return (await store.listAddresses(userId)).find((a) => a.is_default) ?? null;
}

// --- catalogue -------------------------------------------------------------------------------

export async function searchRestaurants(store: CommerceStore, userId: string, input: SearchInput, now: Date) {
  const [profile, cart] = await Promise.all([store.getProfile(userId), store.getCart(userId)]);
  const c = tighten(fromProfile(profile), fromInput(cart.constraints), {
    diet: input.diet ?? null,
    excludeAllergens: input.exclude_allergens ?? [],
  });
  const city = input.city ?? profile.city;

  const home = input.lat === undefined ? await location(store, userId) : null;
  // A saved address in another city is not a usable origin for this search.
  const origin: Point | null =
    input.lat !== undefined ? { lat: input.lat, lng: input.lng! } : home && (!city || home.city === city) ? home : null;
  if (input.max_eta !== undefined && !origin) {
    throw new CommerceError("LOCATION_REQUIRED", "An ETA filter needs lat and lng, or a default address in this city.");
  }

  const text = (s: string) => s.toLowerCase();
  const restaurants = (await store.listRestaurants(city)).filter(
    (r) =>
      (input.include_closed || r.is_open) &&
      (!input.open_now || isOpenNow(r, now)) &&
      (!input.cuisine || text(r.cuisine) === text(input.cuisine)) &&
      (input.min_rating === undefined || r.rating >= input.min_rating) &&
      (input.max_price_band === undefined || r.price_band <= input.max_price_band),
  );

  // A single dish must fit inside the total budget.
  const priceCap = Math.min(input.max_price ?? Infinity, c.maxTotal ?? Infinity);
  const dishes = await store.dishesByRestaurants(restaurants.map((r) => r.id));
  const byRestaurant = new Map<string, Dish[]>();
  for (const d of dishes) {
    const ok =
      dishViolations(d, c).length === 0 &&
      d.price <= priceCap &&
      (input.min_spice === undefined || d.spice_level >= input.min_spice) &&
      (input.max_spice === undefined || d.spice_level <= input.max_spice);
    if (ok) byRestaurant.set(d.restaurant_id, [...(byRestaurant.get(d.restaurant_id) ?? []), d]);
  }

  const q = input.q ? text(input.q) : null;
  const results = restaurants.flatMap((r) => {
    let matches = byRestaurant.get(r.id) ?? [];
    if (q && !text(r.name).includes(q)) matches = matches.filter((d) => text(d.name).includes(q));
    if (input.max_eta !== undefined) matches = matches.filter((d) => etaMinutes([d.prep_minutes], r, origin!) <= input.max_eta!);
    if (!matches.length) return [];
    // Fastest single matching dish; the cart ETA is recalculated from what is actually ordered.
    const eta = origin ? Math.min(...matches.map((d) => etaMinutes([d.prep_minutes], r, origin))) : null;
    return [{ ...r, open_now: isOpenNow(r, now), eta_minutes: eta, matching_dishes: matches.length }];
  });
  results.sort((a, b) => b.rating - a.rating || a.id.localeCompare(b.id));
  return { city, applied_constraints: toStored(c), restaurants: results };
}

export async function getMenu(store: CommerceStore, userId: string, id: string, onlyAllowed: boolean, now: Date) {
  const restaurant = await store.getRestaurant(id);
  if (!restaurant) throw new CommerceError("NOT_FOUND", `No restaurant ${id}.`);
  const [profile, cart, dishes] = await Promise.all([
    store.getProfile(userId),
    store.getCart(userId),
    store.dishesByRestaurants([id]),
  ]);
  const c = tighten(fromProfile(profile), fromInput(cart.constraints));
  const menu = dishes.map((d) => {
    const violations = dishViolations(d, c);
    return { ...d, allowed: violations.length === 0, violations };
  });
  return {
    restaurant: { ...restaurant, open_now: isOpenNow(restaurant, now) },
    dishes: onlyAllowed ? menu.filter((d) => d.allowed) : menu,
  };
}

// --- cart ------------------------------------------------------------------------------------

export type Issue = { code: string; message: string; dish_id?: string };

/** Re-check a cart against the current profile and catalogue. */
export async function evaluate(store: CommerceStore, userId: string, cart: CartRow, now: Date) {
  const [profile, dishes, restaurant, home] = await Promise.all([
    store.getProfile(userId),
    store.dishesByIds(cart.items.map((i) => i.dish_id)),
    cart.restaurant_id ? store.getRestaurant(cart.restaurant_id) : null,
    location(store, userId),
  ]);
  const c = tighten(fromProfile(profile), fromInput(cart.constraints));
  const issues: Issue[] = [];
  if (!c.diet) issues.push({ code: "DIET_NOT_SET", message: "Set a diet before ordering." });

  const lines = cart.items.map((item) => {
    const dish = dishes.find((d) => d.id === item.dish_id);
    if (!dish) throw new Error(`Cart references missing dish ${item.dish_id}`);
    for (const v of dishViolations(dish, c)) {
      issues.push({
        code: v.code,
        dish_id: dish.id,
        message: v.code === "DIET_CONFLICT" ? `${dish.name} is not ${v.diet}.` : `${dish.name} contains ${v.allergens.join(", ")}.`,
      });
    }
    return { dish_id: dish.id, name: dish.name, unit_price: dish.price, price: dish.price, quantity: item.quantity, prep_minutes: dish.prep_minutes };
  });

  const total = subtotal(lines);
  if (c.maxTotal !== null && total > c.maxTotal) {
    issues.push({ code: "BUDGET_EXCEEDED", message: `Total Rs ${total} is above the budget of Rs ${c.maxTotal}.` });
  }
  if (restaurant && !isOpenNow(restaurant, now)) {
    issues.push({
      code: "RESTAURANT_CLOSED",
      message: restaurant.is_open ? `Outside opening hours (${restaurant.open_hours} IST).` : "Restaurant is not taking orders.",
    });
  }

  return { constraints: c, restaurant, lines, total, issues, home };
}

async function view(store: CommerceStore, userId: string, now: Date) {
  const cart = await store.getCart(userId);
  const e = await evaluate(store, userId, cart, now);
  const deliverable = e.restaurant && e.home && e.home.city === e.restaurant.city;
  return {
    version: cart.version,
    restaurant: e.restaurant && { id: e.restaurant.id, name: e.restaurant.name, city: e.restaurant.city },
    items: e.lines.map(({ price, ...l }) => ({ ...l, line_total: price * l.quantity })),
    total: e.total,
    eta_minutes: deliverable ? etaMinutes(e.lines.map((l) => l.prep_minutes), e.restaurant!, e.home!) : null,
    constraints: toStored(e.constraints),
    valid: cart.items.length > 0 && e.issues.length === 0,
    issues: e.issues,
  };
}

export const getCart = view;

/** Read, change, check, write. Retries if another request changed the cart in between. */
async function mutate(store: CommerceStore, userId: string, change: (cart: CartRow) => Promise<CartRow>) {
  for (let attempt = 0; attempt < 5; attempt++) {
    const next = await change(await store.getCart(userId));
    if (await store.saveCart(userId, next)) return;
  }
  throw new CommerceError("CART_CONFLICT", "The cart is changing too quickly. Try again.");
}

/**
 * Checks for anything that adds food: closed flag, diet, allergens, budget.
 * Removing or reducing is never blocked, so a user can always repair a cart.
 */
async function assertCanIncrease(store: CommerceStore, userId: string, next: CartRow, dishId: string) {
  const [profile, dishes] = await Promise.all([store.getProfile(userId), store.dishesByIds(next.items.map((i) => i.dish_id))]);
  const c = tighten(fromProfile(profile), fromInput(next.constraints));
  const dish = dishes.find((d) => d.id === dishId)!;
  const restaurant = (await store.getRestaurant(dish.restaurant_id)) as Restaurant;
  // Outside opening hours a cart may still be built; preview refuses it.
  if (!restaurant.is_open) throw new CommerceError("RESTAURANT_CLOSED", `${restaurant.name} is not taking orders.`);

  const [violation] = dishViolations(dish, c);
  if (violation?.code === "DIET_CONFLICT") throw new CommerceError("DIET_CONFLICT", `${dish.name} is not ${violation.diet}.`, violation);
  if (violation) throw new CommerceError("ALLERGEN_CONFLICT", `${dish.name} contains ${violation.allergens.join(", ")}.`, violation);

  const total = subtotal(next.items.map((i) => ({ quantity: i.quantity, price: dishes.find((d) => d.id === i.dish_id)!.price })));
  if (c.maxTotal !== null && total > c.maxTotal) {
    throw new CommerceError("BUDGET_EXCEEDED", `Total would be Rs ${total}, above the budget of Rs ${c.maxTotal}.`, { total, budget: c.maxTotal });
  }
}

/** `replace` swaps out the cart's items in the same write. Cart constraints are kept, never loosened. */
export async function addItem(store: CommerceStore, userId: string, input: AddItemInput, now: Date, { replace = false } = {}) {
  const { dish_id, quantity, constraints } = addItemSchema.parse(input);
  const [dish] = await store.dishesByIds([dish_id]);
  if (!dish) throw new CommerceError("NOT_FOUND", `No dish ${dish_id}.`);

  await mutate(store, userId, async (current) => {
    const cart = replace ? { ...current, items: [], restaurant_id: null } : current;
    if (cart.items.length && cart.restaurant_id !== dish.restaurant_id) {
      throw new CommerceError("DIFFERENT_RESTAURANT", "The cart holds food from another restaurant. Clear it first.");
    }
    const had = cart.items.find((i) => i.dish_id === dish_id)?.quantity ?? 0;
    if (had + quantity > CART_QUANTITY_MAX) {
      throw new CommerceError("QUANTITY_LIMIT", `At most ${CART_QUANTITY_MAX} of one dish.`);
    }
    const next: CartRow = {
      ...cart,
      restaurant_id: dish.restaurant_id,
      constraints: toStored(tighten(fromInput(cart.constraints), fromInput(constraints))),
      items: [...cart.items.filter((i) => i.dish_id !== dish_id), { dish_id, quantity: had + quantity }],
    };
    await assertCanIncrease(store, userId, next, dish_id);
    return next;
  });
  return view(store, userId, now);
}

export async function updateItem(store: CommerceStore, userId: string, dishId: string, quantity: number, now: Date) {
  await mutate(store, userId, async (cart) => {
    const item = cart.items.find((i) => i.dish_id === dishId);
    if (!item) throw new CommerceError("NOT_FOUND", `${dishId} is not in the cart.`);
    const next = { ...cart, items: cart.items.map((i) => (i === item ? { dish_id: dishId, quantity } : i)) };
    if (quantity > item.quantity) await assertCanIncrease(store, userId, next, dishId);
    return next;
  });
  return view(store, userId, now);
}

export async function removeItem(store: CommerceStore, userId: string, dishId: string, now: Date) {
  await mutate(store, userId, async (cart) => {
    const items = cart.items.filter((i) => i.dish_id !== dishId);
    if (items.length === cart.items.length) throw new CommerceError("NOT_FOUND", `${dishId} is not in the cart.`);
    return { ...cart, items, restaurant_id: items.length ? cart.restaurant_id : null };
  });
  return view(store, userId, now);
}

/** Empties the cart and drops the extra per-cart constraints. The profile is unaffected. */
export async function clearCart(store: CommerceStore, userId: string, now: Date) {
  await mutate(store, userId, async (cart) => ({ ...cart, items: [], restaurant_id: null, constraints: {} }));
  return view(store, userId, now);
}

// --- order preview ---------------------------------------------------------------------------

/** Prices and checks the stored cart on the server. Creates no order. */
export async function previewOrder(store: CommerceStore, userId: string, addressId: string | undefined, now: Date) {
  const cart = await store.getCart(userId);
  if (!cart.id || !cart.items.length) throw new CommerceError("CART_NOT_ORDERABLE", "The cart is empty.");
  const e = await evaluate(store, userId, cart, now);

  const address = (await store.listAddresses(userId)).find((a) => (addressId ? a.id === addressId : a.is_default));
  if (!address) {
    if (addressId) throw new CommerceError("NOT_FOUND", "No such address.");
    throw new CommerceError("LOCATION_REQUIRED", "Add a delivery address first.");
  }
  const issues = [...e.issues];
  if (address.city !== e.restaurant!.city) {
    issues.push({ code: "OUT_OF_CITY", message: `${e.restaurant!.name} does not deliver to ${address.city}.` });
  }
  if (issues.length) throw new CommerceError("CART_NOT_ORDERABLE", "The cart cannot be ordered.", { issues });

  const snapshot = {
    restaurant: { id: e.restaurant!.id, name: e.restaurant!.name },
    items: e.lines.map(({ price, ...l }) => ({ ...l, line_total: price * l.quantity })),
    address,
    total: e.total,
    eta_minutes: etaMinutes(e.lines.map((l) => l.prep_minutes), e.restaurant!, address),
    constraints: toStored(e.constraints),
    requires_second_approval: e.total > SECOND_APPROVAL_ABOVE,
  };
  // Only the hash is stored. place_order (orders.ts) consumes the token once.
  const token = randomBytes(32).toString("base64url");
  const expiresAt = new Date(now.getTime() + PREVIEW_TTL_MS).toISOString();
  const id = await store.insertPreview({
    user_id: userId,
    cart_id: cart.id,
    cart_version: cart.version,
    snapshot,
    total: e.total,
    token_hash: sha256(token),
    expires_at: expiresAt,
  });
  return { preview_id: id, confirmation_token: token, expires_at: expiresAt, ...snapshot };
}
