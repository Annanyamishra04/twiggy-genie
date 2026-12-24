/** Input contracts. Strict: a misspelt safety filter is rejected, never silently ignored. */
import { z } from "zod";
import { ALLERGENS, CART_QUANTITY_MAX, CART_QUANTITY_MIN, CITIES, DIETS, SPICE_MAX, SPICE_MIN } from "@/domain/constants";

const diet = z.enum(DIETS);
const allergens = z.array(z.enum(ALLERGENS)).max(ALLERGENS.length);
const rupees = z.number().int().positive().max(1_000_000);
const quantity = z.number().int().min(CART_QUANTITY_MIN).max(CART_QUANTITY_MAX);
const dishId = z.string().regex(/^D\d{4}$/);
export const restaurantId = z.string().regex(/^R\d{3}$/);

/** All four fields are required so a partial update cannot silently wipe allergens. */
export const profileSchema = z.strictObject({
  diet: diet.nullable(),
  allergens,
  city: z.enum(CITIES).nullable(),
  budget: rupees.nullable(),
});

export const constraintsSchema = z.strictObject({
  diet: diet.optional(),
  exclude_allergens: allergens.optional(),
  max_total: rupees.optional(),
});

// Query-string values arrive as text.
const num = (schema: z.ZodNumber) =>
  z.preprocess((v) => (typeof v === "string" && v.trim() !== "" ? Number(v) : v), schema);
const bool = z.preprocess((v) => (v === "true" ? true : v === "false" ? false : v), z.boolean());
const list = z.preprocess((v) => (typeof v === "string" ? v.split(",").filter(Boolean) : v), allergens);

const lat = num(z.number().min(-90).max(90));
const lng = num(z.number().min(-180).max(180));

export const searchSchema = z
  .strictObject({
    city: z.enum(CITIES).optional(),
    cuisine: z.string().max(40).optional(),
    q: z.string().max(80).optional(),
    min_rating: num(z.number().min(0).max(5)).optional(),
    max_price_band: num(z.number().int().min(1).max(4)).optional(),
    max_price: num(z.number().int().positive()).optional(),
    diet: diet.optional(),
    exclude_allergens: list.optional(),
    min_spice: num(z.number().int().min(SPICE_MIN).max(SPICE_MAX)).optional(),
    max_spice: num(z.number().int().min(SPICE_MIN).max(SPICE_MAX)).optional(),
    max_eta: num(z.number().int().positive()).optional(),
    open_now: bool.optional(),
    include_closed: bool.optional(),
    lat: lat.optional(),
    lng: lng.optional(),
  })
  .refine((v) => (v.lat === undefined) === (v.lng === undefined), "lat and lng must be given together");

export const menuSchema = z.strictObject({ only_allowed: bool.optional() });

export const addItemSchema = z.strictObject({
  dish_id: dishId,
  quantity: quantity.default(1),
  constraints: constraintsSchema.optional(),
});
export const updateItemSchema = z.strictObject({ quantity });
export const previewSchema = z.strictObject({ address_id: z.uuid().optional() });

export const addressSchema = z.strictObject({
  label: z.string().trim().min(1).max(60),
  line: z.string().trim().min(1).max(300),
  city: z.enum(CITIES),
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
  is_default: z.boolean().default(false),
});

export type Profile = z.infer<typeof profileSchema>;
export type SearchInput = z.infer<typeof searchSchema>;
export type AddItemInput = z.input<typeof addItemSchema>;
export type AddressInput = z.input<typeof addressSchema>;
