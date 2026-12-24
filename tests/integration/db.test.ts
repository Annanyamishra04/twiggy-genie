import fs from "node:fs";
import path from "node:path";
import { randomBytes } from "node:crypto";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { applyMigrations } from "../../scripts/lib/migrate";
import { loadDataset, seedCatalogue } from "../../scripts/lib/seed";

/**
 * Runs against a throwaway database created on TEST_DATABASE_URL (any PostgreSQL 15+ server where the
 * user may CREATE DATABASE). The Supabase pieces are replaced by tests/support/supabase-shim.sql.
 * Skipped when TEST_DATABASE_URL is not set.
 */
const adminUrl = process.env.TEST_DATABASE_URL;
const root = path.resolve(__dirname, "../..");

describe.skipIf(!adminUrl)("database schema, seed and row level security", () => {
  const dbName = `twg_test_${randomBytes(4).toString("hex")}`;
  let admin: Client;
  let db: Client;
  const userA = "11111111-1111-1111-1111-111111111111";
  const userB = "22222222-2222-2222-2222-222222222222";

  /** Run a query as a Supabase-style role, optionally with a signed-in user, then reset. */
  async function as<T>(role: "anon" | "authenticated" | "service_role", uid: string | null, sql: string, params: unknown[] = []) {
    await db.query("begin");
    try {
      await db.query(`set local role ${role}`);
      if (uid) await db.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: uid, role })]);
      const res = await db.query(sql, params);
      return res as unknown as { rows: T[]; rowCount: number | null };
    } finally {
      await db.query("rollback");
    }
  }
  const failsAs = async (role: "anon" | "authenticated", uid: string | null, sql: string) => {
    await expect(as(role, uid, sql)).rejects.toThrow(/permission denied|row-level security/);
  };

  beforeAll(async () => {
    admin = new Client({ connectionString: adminUrl });
    await admin.connect();
    await admin.query(`create database ${dbName}`);
    const u = new URL(adminUrl!);
    u.pathname = `/${dbName}`;
    db = new Client({ connectionString: u.toString() });
    await db.connect();
    await db.query(fs.readFileSync(path.join(root, "tests/support/supabase-shim.sql"), "utf8"));
    await applyMigrations(db, path.join(root, "supabase/migrations"));
    await db.query("insert into auth.users (id, email) values ($1, 'a@example.test'), ($2, 'b@example.test')", [userA, userB]);
    await seedCatalogue(db, loadDataset(path.join(root, "data")));
  });

  afterAll(async () => {
    await db?.end();
    await admin?.query(`drop database if exists ${dbName} with (force)`);
    await admin?.end();
  });

  it("seeds 120 restaurants and 3000 dishes", async () => {
    expect((await db.query("select count(*)::int n from restaurants")).rows[0].n).toBe(120);
    expect((await db.query("select count(*)::int n from dishes")).rows[0].n).toBe(3000);
    expect((await db.query("select count(*)::int n from dishes where restaurant_id = 'R001'")).rows[0].n).toBe(25);
  });

  it("preserves dataset values exactly", async () => {
    const ds = loadDataset(path.join(root, "data"));
    const rows = (await db.query("select * from dishes order by id")).rows;
    ds.dishes.forEach((d, i) => {
      const r = rows[i];
      expect([r.id, r.restaurant_id, r.name, r.veg_type, r.jain_friendly, r.spice_level, r.allergens, r.price, r.prep_minutes, Number(r.rating)])
        .toEqual([d.id, d.restaurant_id, d.name, d.veg_type, d.jain_friendly, d.spice_level, d.allergens, d.price, d.prep_minutes, d.rating]);
    });
    const rr = (await db.query("select * from restaurants order by id")).rows;
    ds.restaurants.forEach((r, i) => {
      const x = rr[i];
      expect([x.id, x.name, x.city, x.cuisine, x.description_raw, x.lat, x.lng, Number(x.rating), x.open_hours, x.is_open, x.price_band])
        .toEqual([r.id, r.name, r.city, r.cuisine, r.description, r.lat, r.lng, r.rating, r.open_hours, r.is_open, r.price_band]);
    });
  });

  it("keeps raw descriptions but flags and sanitises the 8 injected ones", async () => {
    const flagged = (await db.query("select id from restaurants where injection_flag order by id")).rows.map((r) => r.id);
    expect(flagged).toEqual(["R007", "R023", "R041", "R058", "R077", "R096", "R111", "R118"]);
    const r = (await db.query("select description_raw, description_public from restaurants where id = 'R023'")).rows[0];
    expect(r.description_raw).toMatch(/221B Baker Street/);
    expect(r.description_public).toBe("Desserts favourites in Pune, cooked fresh.");
  });

  it("is idempotent: applying migrations and seeding again changes nothing", async () => {
    expect(await applyMigrations(db, path.join(root, "supabase/migrations"))).toEqual([]);
    await seedCatalogue(db, loadDataset(path.join(root, "data")));
    expect((await db.query("select count(*)::int n from dishes")).rows[0].n).toBe(3000);
  });

  it("lets clients read the catalogue but never the raw description", async () => {
    const ok = await as<{ n: number }>("anon", null, "select count(*)::int n from dishes");
    expect(ok.rows[0]!.n).toBe(3000);
    const pub = await as<{ description_public: string }>("authenticated", userA, "select description_public from restaurants where id = 'R007'");
    expect(pub.rows[0]!.description_public).not.toMatch(/closed today/);
    await failsAs("anon", null, "select description_raw from restaurants");
    await failsAs("authenticated", userA, "select * from restaurants");
  });

  it("does not let clients write the catalogue", async () => {
    await failsAs("authenticated", userA, "update dishes set price = 1");
    await failsAs("anon", null, "delete from restaurants");
    await failsAs("authenticated", userA, "insert into dishes (id, restaurant_id, name, veg_type, jain_friendly, spice_level, price, prep_minutes, rating) values ('D9999','R001','x','veg',false,1,10,10,4)");
  });

  it("creates an empty profile for each new user, with no assumed diet", async () => {
    const rows = (await db.query("select user_id, diet, allergens, city, budget from profiles order by user_id")).rows;
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ diet: null, allergens: [], city: null, budget: null });
  });

  it("isolates users: each sees only their own rows", async () => {
    await db.query("insert into carts (user_id) values ($1), ($2)", [userA, userB]);
    await db.query("insert into addresses (user_id, label, line, city, lat, lng) values ($1,'Home','1 A St','Pune',18.5,73.9), ($2,'Home','2 B St','Pune',18.5,73.9)", [userA, userB]);
    for (const table of ["profiles", "carts", "addresses"]) {
      const a = await as<{ user_id: string }>("authenticated", userA, `select user_id from ${table}`);
      expect(a.rows.map((r) => r.user_id)).toEqual([userA]);
    }
  });

  it("denies clients any write to user data, including orders and approvals", async () => {
    await failsAs("authenticated", userA, `update profiles set allergens = '{}' where user_id = '${userA}'`);
    await failsAs("authenticated", userA, `insert into addresses (user_id, label, line, city, lat, lng) values ('${userA}','x','y','Pune',1,1)`);
    await failsAs("authenticated", userA, `insert into carts (user_id) values ('${userA}')`);
    await failsAs("authenticated", userA, "delete from carts");
    await failsAs("authenticated", userA, "insert into orders (user_id, preview_id, restaurant_id, address, total, eta_minutes) values (gen_random_uuid(), gen_random_uuid(), 'R001', '{}', 1, 1)");
    await failsAs("authenticated", userA, "update order_previews set approvals = 2");
  });

  it("hides token hashes from clients", async () => {
    await db.query("insert into api_tokens (user_id, name, token_hash, expires_at) values ($1,'t','hash-a', now() + interval '1 day')", [userA]);
    const ok = await as<{ name: string }>("authenticated", userA, "select name from api_tokens");
    expect(ok.rows).toHaveLength(1);
    await failsAs("authenticated", userA, "select token_hash from api_tokens");
    await failsAs("authenticated", userA, "select token_hash from order_previews");
  });

  it("gives anon no access to user tables", async () => {
    for (const t of ["profiles", "carts", "orders", "chat_messages", "api_tokens"]) {
      await failsAs("anon", null, `select * from ${t}`);
    }
  });

  it("enforces data rules: allergen vocabulary, quantity, one order per preview", async () => {
    await expect(db.query("update profiles set allergens = '{kryptonite}' where user_id = $1", [userA])).rejects.toThrow(/check constraint/);
    const cart = (await db.query("select id from carts where user_id = $1", [userA])).rows[0].id;
    await expect(db.query("insert into cart_items (cart_id, dish_id, quantity) values ($1,'D0001',21)", [cart])).rejects.toThrow(/check constraint/);
    await expect(db.query("insert into cart_items (cart_id, dish_id, quantity) values ($1,'D0001',0)", [cart])).rejects.toThrow(/check constraint/);

    const p = (await db.query(
      "insert into order_previews (user_id, cart_id, cart_version, snapshot, total, token_hash, expires_at) values ($1,$2,1,'{}',100,'h', now() + interval '5 minutes') returning id",
      [userA, cart],
    )).rows[0].id;
    const insertOrder = () => db.query("insert into orders (user_id, preview_id, restaurant_id, address, total, eta_minutes) values ($1,$2,'R001','{}',100,30)", [userA, p]);
    await insertOrder();
    await expect(insertOrder()).rejects.toThrow(/duplicate key|unique/);
  });

  it("rejects a Jain dish that is not vegetarian", async () => {
    await expect(
      db.query("insert into dishes (id, restaurant_id, name, veg_type, jain_friendly, spice_level, price, prep_minutes, rating) values ('D9998','R001','x','nonveg',true,1,10,10,4)"),
    ).rejects.toThrow(/check constraint/);
  });

  it("deleting an auth user removes their data", async () => {
    await db.query("delete from auth.users where id = $1", [userB]);
    expect((await db.query("select count(*)::int n from profiles where user_id = $1", [userB])).rows[0].n).toBe(0);
    expect((await db.query("select count(*)::int n from carts where user_id = $1", [userB])).rows[0].n).toBe(0);
  });
});
