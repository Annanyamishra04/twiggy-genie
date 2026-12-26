/** Bulk seeding against a real, throwaway PostgreSQL database. */
import fs from "node:fs";
import path from "node:path";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { applyMigrations } from "../../scripts/lib/migrate";
import { loadDataset, seedCatalogue } from "../../scripts/lib/seed";

const root = path.resolve(__dirname, "../..");
const dataset = loadDataset(path.join(root, "data"));
const admin = process.env.TEST_DATABASE_URL;

describe.skipIf(!admin)("bulk seed", () => {
  const name = `twg_seed_${Date.now()}`;
  const open = async (database?: string) => {
    const url = new URL(admin!);
    if (database) url.pathname = `/${database}`;
    const client = new Client({ connectionString: url.toString() });
    await client.connect();
    return client;
  };
  let db: Client;
  const counts = async () => (await db.query("select (select count(*)::int from restaurants) r, (select count(*)::int from dishes) d")).rows[0];

  beforeAll(async () => {
    const root_ = await open();
    await root_.query(`create database ${name}`);
    await root_.end();
    db = await open(name);
    await db.query(fs.readFileSync(path.join(root, "tests/support/supabase-shim.sql"), "utf8"));
    await applyMigrations(db, path.join(root, "supabase/migrations"));
  }, 60_000);
  afterAll(async () => {
    await db?.end();
    const root_ = await open();
    await root_.query(`drop database if exists ${name} with (force)`);
    await root_.end();
  });

  it("commits nothing when a dish batch is invalid", async () => {
    const dishes = dataset.dishes.map((d, i) => (i === 2999 ? { ...d, restaurant_id: "R999" } : d));
    await expect(seedCatalogue(db, { ...dataset, dishes })).rejects.toThrow(/foreign key/);
    expect(await counts()).toEqual({ r: 0, d: 0 });
  });

  it("stores the dataset exactly and is idempotent", async () => {
    await seedCatalogue(db, dataset);
    await db.query("update dishes set price = 1 where id = 'D0001'");
    await seedCatalogue(db, dataset);
    expect(await counts()).toEqual({ r: 120, d: 3000 });
    const dishes = (await db.query("select id, restaurant_id, name, veg_type, jain_friendly, spice_level, allergens, price, prep_minutes, rating::float from dishes order by id")).rows;
    expect(dishes).toEqual([...dataset.dishes].sort((a, b) => a.id.localeCompare(b.id)));
    const restaurants = (await db.query("select id, name, city, cuisine, description_raw as description, lat, lng, rating::float, open_hours, is_open, price_band from restaurants order by id")).rows;
    expect(restaurants).toEqual([...dataset.restaurants].sort((a, b) => a.id.localeCompare(b.id)));
  }, 60_000);

  it("gives up instead of waiting for another session's locks", async () => {
    const other = await open(name);
    await other.query("begin");
    await other.query("update restaurants set name = name where id = 'R001'");
    await expect(seedCatalogue(db, dataset, { lockTimeoutMs: 300 })).rejects.toMatchObject({ code: "55P03" });
    await other.query("rollback");
    await other.end();
    await expect(seedCatalogue(db, dataset)).resolves.toMatchObject({ dishes: 3000 });
  }, 60_000);
});
