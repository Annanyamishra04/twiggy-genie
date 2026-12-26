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

export interface SeedOptions {
  onProgress?: (table: "restaurants" | "dishes", done: number, total: number) => void;
  /** How long to wait for rows locked by another session before giving up. */
  lockTimeoutMs?: number;
}

const BATCH = { restaurants: 40, dishes: 500 };
const COLUMNS = {
  restaurants: ["id", "name", "city", "cuisine", "description_raw", "description_public", "injection_flag", "lat", "lng", "rating", "open_hours", "is_open", "price_band"],
  dishes: ["id", "restaurant_id", "name", "veg_type", "jain_friendly", "spice_level", "allergens", "price", "prep_minutes", "rating"],
};

/** One statement and one parameter per batch: the rows travel as JSON and take their types from the table. */
function upsert(table: keyof typeof COLUMNS): string {
  const columns = COLUMNS[table];
  return `insert into public.${table} (${columns.join(", ")})
    select ${columns.join(", ")} from jsonb_populate_recordset(null::public.${table}, $1::jsonb)
    on conflict (id) do update set ${columns.slice(1).map((c) => `${c} = excluded.${c}`).join(", ")}`;
}

/** Upsert the dataset in one transaction. Safe to run repeatedly. IDs and values are written as given. */
export async function seedCatalogue(client: Client, dataset: Dataset, options: SeedOptions = {}): Promise<SeedSummary> {
  const flaggedRestaurants: string[] = [];
  const restaurants = dataset.restaurants.map(({ description, ...r }) => {
    const s = sanitiseDescription(description);
    if (s.flagged) flaggedRestaurants.push(r.id);
    return { ...r, description_raw: description, description_public: s.publicText, injection_flag: s.flagged };
  });
  const tables = { restaurants, dishes: dataset.dishes } as const;

  try {
    // SET LOCAL lasts only for this transaction, so it is safe behind a shared pooler.
    // The idle limit makes the server drop an abandoned seed instead of holding its locks.
    await client.query("begin");
    await client.query(`set local lock_timeout = ${Math.trunc(options.lockTimeoutMs ?? 10_000)}; set local statement_timeout = '60s'; set local idle_in_transaction_session_timeout = '60s'`);
    for (const table of ["restaurants", "dishes"] as const) {
      const rows: readonly { id: string }[] = tables[table];
      for (let from = 0; from < rows.length; from += BATCH[table]) {
        await client.query(upsert(table), [JSON.stringify(rows.slice(from, from + BATCH[table]))]);
        options.onProgress?.(table, Math.min(from + BATCH[table], rows.length), rows.length);
      }
      // Verify before committing: every dataset ID must be there.
      const found = await client.query<{ n: number }>(`select count(*)::int as n from public.${table} where id = any($1::text[])`, [rows.map((r) => r.id)]);
      if (found.rows[0]?.n !== rows.length) throw new Error(`Only ${found.rows[0]?.n ?? 0} of ${rows.length} ${table} were stored.`);
    }
    await client.query("commit");
  } catch (err) {
    // If the connection is gone the server rolls back by itself; keep the original error.
    await client.query("rollback").catch(() => {});
    throw err;
  }
  return { restaurants: restaurants.length, dishes: dataset.dishes.length, flaggedRestaurants };
}
