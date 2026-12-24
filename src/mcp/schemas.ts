/**
 * Tool contracts. Inputs are strict: a misspelt safety field is rejected, never silently dropped.
 * Outputs describe exactly what is returned; the SDK and clients validate against them.
 */
import { z } from "zod";
import { constraintsSchema, restaurantId } from "@/commerce/schemas";
import { ALLERGENS, CART_QUANTITY_MAX, CART_QUANTITY_MIN, CITIES, DIETS, SPICE_MAX, SPICE_MIN, VEG_TYPES } from "@/domain/constants";

const diet = z.enum(DIETS);
const allergen = z.enum(ALLERGENS);
const spice = z.number().int().min(SPICE_MIN).max(SPICE_MAX);

export const input = {
  search_restaurants: z.strictObject({
    city: z.enum(CITIES).optional().describe("Defaults to the profile city"),
    cuisine: z.string().max(40).optional(),
    q: z.string().max(80).optional().describe("Restaurant or dish name"),
    min_rating: z.number().min(0).max(5).optional(),
    max_price_band: z.number().int().min(1).max(4).optional(),
    max_price: z.number().int().positive().optional().describe("Max price of a dish, rupees"),
    diet: diet.optional().describe("Can only tighten the profile"),
    exclude_allergens: z.array(allergen).max(ALLERGENS.length).optional().describe("Added to the profile's allergens"),
    min_spice: spice.optional(),
    max_spice: spice.optional(),
    max_eta: z.number().int().positive().optional().describe("Minutes"),
    open_now: z.boolean().optional(),
    include_closed: z.boolean().optional(),
    lat: z.number().min(-90).max(90).optional(),
    lng: z.number().min(-180).max(180).optional(),
    limit: z.number().int().min(1).max(120).optional().describe("Default 20, best rated first"),
  }),
  get_menu: z.strictObject({
    restaurant_id: restaurantId.describe("e.g. R001"),
    only_allowed: z.boolean().optional().describe("Hide dishes the user cannot have"),
  }),
  add_to_cart: z.strictObject({
    dish_id: z.string().regex(/^D\d{4}$/).describe("e.g. D0001"),
    quantity: z.number().int().min(CART_QUANTITY_MIN).max(CART_QUANTITY_MAX).optional().describe("Default 1; added to any already in the cart"),
    constraints: constraintsSchema.optional().describe("Extra limits the user stated. Kept on the cart; can only tighten"),
    replace_cart: z.boolean().optional().describe("Remove the current items first. Use to correct the cart or change restaurant"),
  }),
  view_cart: z.strictObject({}),
  preview_order: z.strictObject({ address_id: z.uuid().optional().describe("Defaults to the default address") }),
  place_order: z.strictObject({
    confirmation_id: z.string().min(1).max(100).describe("From preview_order; single use"),
    second_confirmation_id: z
      .string()
      .min(1)
      .max(100)
      .optional()
      .describe("Only above Rs 2000: returned by the first place_order call. Send after asking the user again"),
    user_declined: z.boolean().optional().describe("true if the user said no: cancels this confirmation_id"),
  }),
  track_order: z.strictObject({ order_id: z.uuid().optional().describe("Defaults to the latest order") }),
  cancel_order: z.strictObject({ order_id: z.uuid() }),
};

const storedConstraints = z.object({
  diet: diet.optional(),
  exclude_allergens: z.array(allergen).optional(),
  max_total: z.number().optional(),
});
const restaurant = z.object({
  id: z.string(),
  name: z.string(),
  city: z.string(),
  cuisine: z.string(),
  lat: z.number(),
  lng: z.number(),
  rating: z.number(),
  open_hours: z.string(),
  is_open: z.boolean(),
  price_band: z.number(),
  open_now: z.boolean(),
});
const violation = z.object({ code: z.string(), diet: diet.optional(), allergens: z.array(allergen).optional() });
const dish = z.object({
  id: z.string(),
  restaurant_id: z.string(),
  name: z.string(),
  veg_type: z.enum(VEG_TYPES),
  jain_friendly: z.boolean(),
  spice_level: z.number(),
  allergens: z.array(allergen),
  price: z.number(),
  prep_minutes: z.number(),
  rating: z.number(),
  allowed: z.boolean(),
  violations: z.array(violation),
});
const line = z.object({ dish_id: z.string(), name: z.string(), unit_price: z.number(), quantity: z.number(), line_total: z.number() });
const cartLine = line.extend({ prep_minutes: z.number() });
const restaurantRef = z.object({ id: z.string(), name: z.string() });
const cart = z.object({
  version: z.number(),
  restaurant: restaurantRef.extend({ city: z.string() }).nullable(),
  items: z.array(cartLine),
  total: z.number(),
  eta_minutes: z.number().nullable(),
  constraints: storedConstraints,
  valid: z.boolean(),
  issues: z.array(z.object({ code: z.string(), message: z.string(), dish_id: z.string().optional() })),
});
const order = z.object({
  order_id: z.string(),
  status: z.enum(["placed", "preparing", "out_for_delivery", "delivered", "cancelled"]),
  status_is_simulated: z.boolean(),
  can_cancel: z.boolean(),
  restaurant: restaurantRef,
  items: z.array(line),
  total: z.number(),
  eta_minutes: z.number(),
  placed_at: z.string(),
  estimated_delivery_at: z.string(),
  cancelled_at: z.string().nullable(),
});

export const output = {
  search_restaurants: z.object({
    city: z.string().nullable(),
    applied_constraints: storedConstraints,
    total_matches: z.number(),
    restaurants: z.array(restaurant.extend({ eta_minutes: z.number().nullable(), matching_dishes: z.number() })),
  }),
  get_menu: z.object({ restaurant, dishes: z.array(dish) }),
  add_to_cart: cart,
  view_cart: cart,
  preview_order: z.object({
    confirmation_id: z.string(),
    expires_at: z.string(),
    restaurant: restaurantRef,
    items: z.array(cartLine),
    address: z.object({
      id: z.string(),
      label: z.string(),
      line: z.string(),
      city: z.string(),
      lat: z.number(),
      lng: z.number(),
      is_default: z.boolean(),
    }),
    total: z.number(),
    eta_minutes: z.number(),
    constraints: storedConstraints,
    requires_second_approval: z.boolean(),
    next_step: z.string(),
  }),
  place_order: order,
  track_order: order,
  cancel_order: order,
};
