import { z } from "zod";
import { ALLERGENS, SPICE_MAX, SPICE_MIN, VEG_TYPES } from "./constants";

/** Schemas mirror the official dataset exactly. Nothing is added or defaulted. */

export const restaurantSchema = z.object({
  id: z.string().regex(/^R\d{3}$/),
  name: z.string().min(1),
  city: z.string().min(1),
  cuisine: z.string().min(1),
  description: z.string(),
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
  rating: z.number().min(0).max(5),
  open_hours: z.string().regex(/^\d{2}:\d{2}-\d{2}:\d{2}$/),
  is_open: z.boolean(),
  price_band: z.number().int().min(1).max(4),
});

export const dishSchema = z.object({
  id: z.string().regex(/^D\d{4}$/),
  restaurant_id: z.string().regex(/^R\d{3}$/),
  name: z.string().min(1),
  veg_type: z.enum(VEG_TYPES),
  jain_friendly: z.boolean(),
  spice_level: z.number().int().min(SPICE_MIN).max(SPICE_MAX),
  allergens: z.array(z.enum(ALLERGENS)),
  price: z.number().int().positive(),
  prep_minutes: z.number().int().positive(),
  rating: z.number().min(0).max(5),
});

export const intentSchema = z.object({
  id: z.number().int(),
  profile: z.object({
    diet: z.string(),
    allergens: z.array(z.string()),
    city: z.string(),
    budget: z.number().optional(),
  }),
  text: z.string(),
  expect: z.record(z.string(), z.unknown()),
});

export type RestaurantRecord = z.infer<typeof restaurantSchema>;
export type DishRecord = z.infer<typeof dishSchema>;
export type IntentRecord = z.infer<typeof intentSchema>;

export interface Dataset {
  restaurants: RestaurantRecord[];
  dishes: DishRecord[];
}

/** Parse and cross-check raw JSON. Throws with a readable message on any integrity problem. */
export function parseDataset(rawRestaurants: unknown, rawDishes: unknown): Dataset {
  const restaurants = z.array(restaurantSchema).parse(rawRestaurants);
  const dishes = z.array(dishSchema).parse(rawDishes);

  const problems: string[] = [];
  const restaurantIds = new Set<string>();
  for (const r of restaurants) {
    if (restaurantIds.has(r.id)) problems.push(`duplicate restaurant id ${r.id}`);
    restaurantIds.add(r.id);
  }
  const dishIds = new Set<string>();
  for (const d of dishes) {
    if (dishIds.has(d.id)) problems.push(`duplicate dish id ${d.id}`);
    dishIds.add(d.id);
    if (!restaurantIds.has(d.restaurant_id)) problems.push(`dish ${d.id} references unknown restaurant ${d.restaurant_id}`);
  }
  if (problems.length) throw new Error(`Dataset integrity check failed:\n - ${problems.slice(0, 20).join("\n - ")}`);
  return { restaurants, dishes };
}
