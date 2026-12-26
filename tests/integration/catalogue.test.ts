/** Discover lists every restaurant; ordering rules still apply. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { filterCatalogue, type CatalogueEntry } from "@/domain/catalogue";
import { CITIES } from "@/domain/constants";
import { startApp, type TestApp } from "../support/app";

describe.skipIf(!(process.env.TEST_DATABASE_URL && process.env.POSTGREST_BIN))("catalogue", () => {
  let app: TestApp;
  let token: string;
  let all: CatalogueEntry[];
  const get = async (path: string) => (await import(path)).GET(new Request("http://app/api/catalogue", { headers: { authorization: `Bearer ${token}` } }));
  const none = { city: "", cuisine: "", q: "", openOnly: false };
  beforeAll(async () => {
    app = await startApp();
    const user = await app.stack.user();
    token = user.token;
    await app.db.query("update profiles set diet='jain', city='Mumbai', allergens='{dairy}', budget=100 where user_id=$1", [user.id]);
    all = ((await (await get("@/app/api/catalogue/route")).json()) as { restaurants: CatalogueEntry[] }).restaurants;
  }, 120_000);
  afterAll(async () => { await app?.stop(); });

  it("returns all 120 whatever the profile, 20 per city, closed ones included", () => {
    expect(filterCatalogue(all, none)).toHaveLength(120);
    for (const city of CITIES) expect(filterCatalogue(all, { ...none, city })).toHaveLength(20);
    expect(all.filter((r) => !r.open_now).length).toBeGreaterThan(0);
  });
  it("filters by cuisine, dish search and open now only when asked", () => {
    const chinese = filterCatalogue(all, { ...none, cuisine: "Chinese" });
    expect(chinese).toHaveLength(15);
    expect(filterCatalogue(all, { ...none, openOnly: true }).every((r) => r.open_now)).toBe(true);
    const dish = all[0]!.dish_names[0]!;
    expect(filterCatalogue(all, { ...none, q: dish.toUpperCase() }).map((r) => r.id)).toContain(all[0]!.id);
    expect(filterCatalogue(all, { ...none, q: "zzzz" })).toEqual([]);
  });
  it("still refuses a forbidden dish when adding to the cart", async () => {
    const id = (await app.db.query("select id from dishes where 'dairy'=any(allergens) limit 1")).rows[0].id;
    const { POST } = await import("@/app/api/cart/items/route");
    const res = await POST(new Request("http://app/api/cart/items", { method: "POST", headers: { authorization: `Bearer ${token}` }, body: JSON.stringify({ dish_id: id }) }));
    expect(res.ok).toBe(false);
  });
});
