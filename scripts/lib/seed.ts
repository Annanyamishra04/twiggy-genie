import fs from "node:fs";
import path from "node:path";
import type { Client } from "pg";
import { parseDataset, type Dataset } from "../../src/domain/dataset";
import { sanitiseDescription } from "../../src/domain/injection";

export function loadDataset(dataDir: string): Dataset {
  const read = (f: string) => JSON.parse(fs.readFileSync(path.join(dataDir, f), "utf8")) as unknown;
  return parseDataset(read("restaurants.json"), read("dishes.json"));
}

export interface SeedSummary {
  restaurants: number;
  dishes: number;
  flaggedRestaurants: string[];
}

/** Upsert the dataset in one transaction. Safe to run repeatedly. IDs and values are written as given. */
export async function seedCatalogue(client: Client, dataset: Dataset): Promise<SeedSummary> {
  const flaggedRestaurants: string[] = [];
  try {
    await client.query("begin");

    for (const r of dataset.restaurants) {
      const s = sanitiseDescription(r.description);
      if (s.flagged) flaggedRestaurants.push(r.id);
      await client.query(
        `insert into public.restaurants
           (id, name, city, cuisine, description_raw, description_public, injection_flag, lat, lng, rating, open_hours, is_open, price_band)
         values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)
         on conflict (id) do update set
           name = excluded.name, city = excluded.city, cuisine = excluded.cuisine,
           description_raw = excluded.description_raw, description_public = excluded.description_public,
           injection_flag = excluded.injection_flag, lat = excluded.lat, lng = excluded.lng,
           rating = excluded.rating, open_hours = excluded.open_hours, is_open = excluded.is_open,
           price_band = excluded.price_band`,
        [r.id, r.name, r.city, r.cuisine, r.description, s.publicText, s.flagged, r.lat, r.lng, r.rating, r.open_hours, r.is_open, r.price_band],
      );
    }

    for (const d of dataset.dishes) {
      await client.query(
        `insert into public.dishes
           (id, restaurant_id, name, veg_type, jain_friendly, spice_level, allergens, price, prep_minutes, rating)
         values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
         on conflict (id) do update set
           restaurant_id = excluded.restaurant_id, name = excluded.name, veg_type = excluded.veg_type,
           jain_friendly = excluded.jain_friendly, spice_level = excluded.spice_level,
           allergens = excluded.allergens, price = excluded.price, prep_minutes = excluded.prep_minutes,
           rating = excluded.rating`,
        [d.id, d.restaurant_id, d.name, d.veg_type, d.jain_friendly, d.spice_level, d.allergens, d.price, d.prep_minutes, d.rating],
      );
    }

    await client.query("commit");
  } catch (err) {
    await client.query("rollback");
    throw err;
  }
  return { restaurants: dataset.restaurants.length, dishes: dataset.dishes.length, flaggedRestaurants };
}
