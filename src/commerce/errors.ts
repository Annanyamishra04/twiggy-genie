import { z } from "zod";

export type ErrorCode =
  | "UNAUTHENTICATED"
  | "FORBIDDEN"
  | "INVALID_INPUT"
  | "NOT_FOUND"
  | "LOCATION_REQUIRED"
  | "RESTAURANT_CLOSED"
  | "DIFFERENT_RESTAURANT"
  | "DIET_CONFLICT"
  | "ALLERGEN_CONFLICT"
  | "BUDGET_EXCEEDED"
  | "QUANTITY_LIMIT"
  | "CART_CONFLICT"
  | "CART_NOT_ORDERABLE"
  | "INVALID_CONFIRMATION"
  | "CONFIRMATION_EXPIRED"
  | "CONFIRMATION_USED"
  | "CART_CHANGED"
  | "PRICE_CHANGED"
  | "APPROVAL_REQUIRED"
  | "SECOND_CONFIRMATION_REQUIRED"
  | "SECOND_CONFIRMATION_INVALID"
  | "CONFIRMATION_REJECTED"
  | "APPROVAL_CANCELLED"
  | "HUMAN_APPROVAL_UNAVAILABLE"
  | "CANNOT_CANCEL"
  | "RATE_LIMITED";

const STATUS: Partial<Record<ErrorCode, number>> = {
  UNAUTHENTICATED: 401,
  FORBIDDEN: 403,
  INVALID_INPUT: 400,
  NOT_FOUND: 404,
  CART_CONFLICT: 409,
  DIFFERENT_RESTAURANT: 409,
  RATE_LIMITED: 429,
};

/** An expected refusal. The message is safe to show to the caller. */
export class CommerceError extends Error {
  readonly status: number;
  constructor(
    readonly code: ErrorCode,
    message: string,
    readonly details?: unknown,
  ) {
    super(message);
    this.name = "CommerceError";
    this.status = STATUS[code] ?? 422;
  }
}

/** An expected refusal, or null for anything that must not be shown to the caller. */
export function asCommerceError(err: unknown): CommerceError | null {
  if (err instanceof CommerceError) return err;
  if (!(err instanceof z.ZodError)) return null;
  return new CommerceError("INVALID_INPUT", "Invalid input.", err.issues.map((i) => ({ path: i.path.join("."), message: i.message })));
}
