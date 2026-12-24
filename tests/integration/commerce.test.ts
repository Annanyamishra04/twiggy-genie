import path from "node:path";
import { createHash } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { loadDataset } from "../../scripts/lib/seed";
import { startStack } from "../support/stack";
import * as commerce from "@/commerce/service";
import { searchSchema, type Profile } from "@/commerce/schemas";
import { CommerceStore } from "@/commerce/store";

vi.mock("next/headers", () => ({ cookies: async () => ({ getAll: () => [], set: () => {} }) }));

const adminUrl = process.env.TEST_DATABASE_URL;
const bin = process.env.POSTGREST_BIN;
const data = loadDataset(path.resolve(__dirname, "../../data"));

const ist = (hhmm: string) => new Date(`2026-12-22T${hhmm}:00+05:30`);
const NOON = ist("12:30");
const R001 = data.restaurants[0]!;
const dishesOf = (id: string) => data.dishes.filter((d) => d.restaurant_id === id);

describe.skipIf(!adminUrl || !bin)("Commerce API (real PostgREST)", () => {
  let stack: Awaited<ReturnType<typeof startStack>>;
  let store: CommerceStore;
  let uid: string;
  let token: string;

  const setProfile = (p: Partial<Profile> = {}) =>
    store.saveProfile(uid, { diet: "nonveg", allergens: [], city: "Bengaluru", budget: null, ...p });
  const home = (city: Profile["city"] = "Bengaluru") =>
    store.addAddress(uid, { label: "Home", line: "1 Test St", city: city!, lat: R001.lat, lng: R001.lng, is_default: true });
  const add = (dish_id: string, quantity = 1, now = NOON) => commerce.addItem(store, uid, { dish_id, quantity }, now);
  const search = (q: Record<string, string>, now = NOON) => commerce.searchRestaurants(store, uid, searchSchema.parse(q), now);
  const code = (p: Promise<unknown>, c: string) => expect(p).rejects.toMatchObject({ code: c });

  beforeAll(async () => {
    stack = await startStack(adminUrl!, bin!);
    store = new CommerceStore(createClient(stack.url, stack.serviceKey, { auth: { persistSession: false } }));
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", stack.url);
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "test-publishable-key-not-real");
    vi.stubEnv("SUPABASE_SECRET_KEY", stack.serviceKey);
  }, 120_000);
  afterAll(async () => stack?.stop());
  beforeEach(async () => {
    ({ id: uid, token } = await stack.user());
    await setProfile();
  });

  describe("profile and token", () => {
    it("stores an eggetarian profile and still rejects unknown diets", async () => {
      await setProfile({ diet: "eggetarian", allergens: ["peanut"], budget: 450 });
      expect(await store.getProfile(uid)).toEqual({ diet: "eggetarian", allergens: ["peanut"], city: "Bengaluru", budget: 450 });
      await expect(stack.db.query("update profiles set diet = 'vegan' where user_id = $1", [uid])).rejects.toThrow(/check constraint/);
    });
    it("resolves an api_token to its owner's diet, allergens, city and budget", async () => {
      await setProfile({ diet: "jain", allergens: ["soy"], budget: 300 });
      await stack.db.query("insert into api_tokens (user_id, name, token_hash, expires_at) values ($1,'t',$2, now() + interval '1 day')", [uid, `h-${uid}`]);
      const { rows } = await stack.db.query(
        "select p.diet, p.allergens, p.city, p.budget from api_tokens t join profiles p using (user_id) where t.token_hash = $1",
        [`h-${uid}`],
      );
      expect(rows).toEqual([{ diet: "jain", allergens: ["soy"], city: "Bengaluru", budget: 300 }]);
    });
    it("does not let a client role call the cart write function", async () => {
      for (const role of ["anon", "authenticated"]) {
        const { rows } = await stack.db.query(
          "select has_function_privilege($1, 'public.commerce_save_cart(uuid,integer,text,jsonb,jsonb)', 'execute') ok", [role]);
        expect(rows[0].ok).toBe(false);
      }
    });
  });

  describe("search", () => {
    it("reads past the 1000-row cap when no city is set", async () => {
      await setProfile({ city: null });
      const res = await search({ include_closed: "true" });
      expect(res.restaurants).toHaveLength(120);
      expect(res.restaurants.reduce((n, r) => n + r.matching_dishes, 0)).toBe(3000);
    });
    it("uses the profile city and hides restaurants not taking orders", async () => {
      const ids = (await search({})).restaurants.map((r) => r.id).sort();
      expect(ids).toEqual(data.restaurants.filter((r) => r.city === "Bengaluru" && r.is_open).map((r) => r.id).sort());
    });
    it("applies profile diet, allergens and budget to dish matches, and a query cannot loosen them", async () => {
      await setProfile({ diet: "eggetarian", allergens: ["dairy"], budget: 200 });
      const res = await search({ diet: "nonveg", max_price: "999" });
      const ok = data.dishes.filter((d) => d.veg_type !== "nonveg" && !d.allergens.includes("dairy") && d.price <= 200);
      expect(res.applied_constraints).toMatchObject({ diet: "eggetarian", exclude_allergens: ["dairy"] });
      for (const r of res.restaurants) expect(r.matching_dishes).toBe(ok.filter((d) => d.restaurant_id === r.id).length);
      expect(res.restaurants.length).toBeGreaterThan(0);
    });
    it("honours constraints already on the cart", async () => {
      await commerce.addItem(store, uid, { dish_id: "D0001", constraints: { exclude_allergens: ["gluten"] } }, NOON);
      const r = (await search({})).restaurants.find((x) => x.id === "R001")!;
      expect(r.matching_dishes).toBe(dishesOf("R001").filter((d) => !d.allergens.includes("gluten")).length);
    });
    it("filters by cuisine, rating, price band, spice and name", async () => {
      const res = await search({ cuisine: "south indian", min_rating: "4", max_price_band: "3", min_spice: "4" });
      expect(res.restaurants.length).toBeGreaterThan(0);
      for (const r of res.restaurants) {
        expect(r.cuisine).toBe("South Indian");
        expect(r.rating).toBeGreaterThanOrEqual(4);
        expect(r.price_band).toBeLessThanOrEqual(3);
        expect(r.matching_dishes).toBe(dishesOf(r.id).filter((d) => d.spice_level >= 4).length);
      }
      expect((await search({ q: "mysore masala" })).restaurants.map((r) => r.id)).toContain("R001");
    });
    it("filters by ETA, and needs a location to do so", async () => {
      await code(search({ max_eta: "30" }), "LOCATION_REQUIRED");
      const res = await search({ max_eta: "30", lat: String(R001.lat), lng: String(R001.lng) });
      expect(res.restaurants.map((r) => r.id)).toContain("R001");
      expect(res.restaurants.every((r) => r.eta_minutes! <= 30)).toBe(true);
    });
    it("open_now respects the clock", async () => {
      expect((await search({ open_now: "true" }, ist("03:00"))).restaurants).toEqual([]);
    });
  });

  describe("menu", () => {
    it("returns all 25 dishes of R001, marks blocked ones, and never a description", async () => {
      await setProfile({ diet: "veg" });
      const res = await commerce.getMenu(store, uid, "R001", false, NOON);
      expect(res.dishes).toHaveLength(25);
      expect(res.dishes[0]!.id).toBe("D0001");
      expect(res.dishes.find((d) => d.id === "D0002")).toMatchObject({ allowed: false });
      expect(JSON.stringify(res)).not.toMatch(/description/);
      const only = await commerce.getMenu(store, uid, "R001", true, NOON);
      expect(only.dishes).toHaveLength(dishesOf("R001").filter((d) => d.veg_type === "veg").length);
    });
    it("404s an unknown restaurant", () => code(commerce.getMenu(store, uid, "R999", false, NOON), "NOT_FOUND"));
  });

  describe("cart", () => {
    it("adds, increments, updates and removes, keeping each user's cart separate", async () => {
      await add("D0001");
      expect((await add("D0001", 2)).total).toBe(343 * 3);
      expect((await commerce.updateItem(store, uid, "D0001", 2, NOON)).total).toBe(686);
      const other = await stack.user();
      expect((await commerce.getCart(store, other.id, NOON)).items).toEqual([]);
      await code(commerce.removeItem(store, other.id, "D0001", NOON), "NOT_FOUND");
      const empty = await commerce.removeItem(store, uid, "D0001", NOON);
      expect(empty).toMatchObject({ items: [], total: 0, restaurant: null, valid: false });
    });
    it("limits quantity to 20 per dish", async () => {
      await add("D0001", 20);
      await code(add("D0001"), "QUANTITY_LIMIT");
    });
    it("holds one restaurant at a time", async () => {
      await add("D0001");
      await code(add(dishesOf("R002")[0]!.id), "DIFFERENT_RESTAURANT");
    });
    it("enforces each diet", async () => {
      const egg = data.dishes.find((d) => d.veg_type === "egg")!;
      await setProfile({ diet: "veg" });
      await code(add(egg.id), "DIET_CONFLICT");
      await setProfile({ diet: "eggetarian" });
      await code(add("D0002"), "DIET_CONFLICT");
      await setProfile({ diet: "jain" });
      await code(add("D0001"), "DIET_CONFLICT");
    });
    it("blocks profile allergens", async () => {
      await setProfile({ allergens: ["tree_nut"] });
      await code(add("D0003"), "ALLERGEN_CONFLICT");
    });
    it("keeps request constraints on the cart; later requests cannot loosen them", async () => {
      await commerce.addItem(store, uid, { dish_id: "D0001", constraints: { exclude_allergens: ["gluten"], max_total: 700 } }, NOON);
      await code(commerce.addItem(store, uid, { dish_id: "D0003", constraints: { max_total: 5000 } }, NOON), "ALLERGEN_CONFLICT");
      await code(add("D0001", 2), "BUDGET_EXCEEDED");
    });
    it("enforces the profile budget on add and on increase, leaving the cart unchanged", async () => {
      await setProfile({ budget: 400 });
      await add("D0001");
      await code(add("D0001"), "BUDGET_EXCEEDED");
      await code(commerce.updateItem(store, uid, "D0001", 2, NOON), "BUDGET_EXCEEDED");
      expect((await commerce.getCart(store, uid, NOON)).total).toBe(343);
    });
    it("re-validates when the profile changes, and still allows removal", async () => {
      await add("D0003");
      await add("D0001");
      await setProfile({ allergens: ["gluten"], budget: 100 });
      const cart = await commerce.getCart(store, uid, NOON);
      expect(cart.valid).toBe(false);
      expect(cart.issues.map((i) => i.code)).toEqual(expect.arrayContaining(["ALLERGEN_CONFLICT", "BUDGET_EXCEEDED"]));
      expect((await commerce.removeItem(store, uid, "D0003", NOON)).items).toHaveLength(1);
    });
    it("refuses a restaurant with is_open=false", async () => {
      await setProfile({ city: null });
      await code(add(dishesOf("R013")[0]!.id), "RESTAURANT_CLOSED");
    });
    it("can be cleared, which also drops per-cart constraints", async () => {
      await commerce.addItem(store, uid, { dish_id: "D0001", constraints: { max_total: 400 } }, NOON);
      expect((await commerce.clearCart(store, uid, NOON)).constraints).toEqual({ diet: "nonveg" });
    });
    it("loses no updates under concurrent adds", async () => {
      await Promise.all([add("D0001"), add("D0001"), add("D0001")]);
      expect((await commerce.getCart(store, uid, NOON)).items[0]!.quantity).toBe(3);
    });
  });

  describe("order preview", () => {
    const preview = (now = NOON, address?: string) => commerce.previewOrder(store, uid, address, now);

    it("prices on the server, records a short-lived preview, stores only the token hash, creates no order", async () => {
      await home();
      await add("D0001", 2);
      const p = await preview();
      expect(p).toMatchObject({ total: 686, eta_minutes: 10, requires_second_approval: false, expires_at: ist("12:35").toISOString() });
      const { rows } = await stack.db.query("select * from order_previews where id = $1", [p.preview_id]);
      expect(rows[0]).toMatchObject({ user_id: uid, total: 686, approvals: 0, consumed_at: null });
      expect(rows[0].token_hash).toBe(createHash("sha256").update(p.confirmation_token).digest("hex"));
      expect((await stack.db.query("select count(*)::int n from orders where user_id = $1", [uid])).rows[0].n).toBe(0);
    });
    it("flags totals above Rs 2000 for a second approval", async () => {
      await home();
      await add("D0001", 6); // Rs 2058
      expect((await preview()).requires_second_approval).toBe(true);
    });
    it("needs a cart and an address", async () => {
      await code(preview(), "CART_NOT_ORDERABLE");
      await add("D0001");
      await code(preview(), "LOCATION_REQUIRED");
    });
    it("cannot use another user's address", async () => {
      const mine = uid;
      const other = await stack.user();
      uid = other.id;
      const theirs = await home();
      uid = mine;
      await add("D0001");
      await code(preview(NOON, theirs.id), "NOT_FOUND");
    });
    it("is refused outside opening hours, although the cart can be built", async () => {
      await home();
      await add("D0001", 1, ist("08:00"));
      await expect(preview(ist("23:00"))).rejects.toMatchObject({ details: { issues: [{ code: "RESTAURANT_CLOSED" }] } });
    });
    it("is refused with no diet set", async () => {
      await setProfile({ diet: null });
      await home();
      await add("D0001");
      await expect(preview()).rejects.toMatchObject({ details: { issues: [{ code: "DIET_NOT_SET" }] } });
    });
    it("is refused for an address in another city", async () => {
      await home("Pune");
      await add("D0001");
      await expect(preview()).rejects.toMatchObject({ details: { issues: [{ code: "OUT_OF_CITY" }] } });
    });
  });

  describe("HTTP routes", () => {
    const req = (url: string, init: RequestInit & { auth?: string | null } = {}) =>
      new Request(`http://app.test${url}`, {
        ...init,
        headers: { ...(init.auth === null ? {} : { authorization: `Bearer ${init.auth ?? token}` }), ...init.headers },
      });

    it("serves add, read, update and delete end to end", async () => {
      const items = await import("@/app/api/cart/items/route");
      const item = await import("@/app/api/cart/items/[dishId]/route");
      const cart = await import("@/app/api/cart/route");
      const params = { params: Promise.resolve({ dishId: "D0001" }) };
      expect((await items.POST(req("/api/cart/items", { method: "POST", body: '{"dish_id":"D0001"}' }))).status).toBe(200);
      expect((await item.PATCH(req("/x", { method: "PATCH", body: '{"quantity":3}' }), params)).status).toBe(200);
      expect(await (await cart.GET(req("/api/cart"))).json()).toMatchObject({ total: 1029 });
      expect((await item.DELETE(req("/x", { method: "DELETE" }), params)).status).toBe(200);
      expect((await cart.DELETE(req("/api/cart", { method: "DELETE" }))).status).toBe(200);
    });
    it("serves search, menu, profile, address and preview", async () => {
      const search = await import("@/app/api/restaurants/route");
      const menu = await import("@/app/api/restaurants/[id]/menu/route");
      const profile = await import("@/app/api/profile/route");
      const addresses = await import("@/app/api/addresses/route");
      const preview = await import("@/app/api/orders/preview/route");
      const body = { diet: "eggetarian", allergens: [], city: "Bengaluru", budget: 500 };
      expect(await (await profile.PUT(req("/api/profile", { method: "PUT", body: JSON.stringify(body) }))).json()).toEqual(body);
      expect((await profile.GET(req("/api/profile"))).status).toBe(200);
      expect((await search.GET(req("/api/restaurants?cuisine=Biryani"))).status).toBe(200);
      expect((await menu.GET(req("/x"), { params: Promise.resolve({ id: "R001" }) })).status).toBe(200);
      const address = { label: "Home", line: "1 St", city: "Bengaluru", lat: 13, lng: 77.6, is_default: true };
      for (const line of ["1 St", "2 St"]) {
        const res = await addresses.POST(req("/api/addresses", { method: "POST", body: JSON.stringify({ ...address, line }) }));
        expect(res.status).toBe(200);
      }
      expect(await (await addresses.GET(req("/api/addresses"))).json()).toHaveLength(2);
      // Empty cart: a clean refusal, independent of the real clock.
      expect((await preview.POST(req("/api/orders/preview", { method: "POST", body: "{}" }))).status).toBe(422);
    });
    it("returns 401, 403 and 400 as appropriate", async () => {
      const cart = await import("@/app/api/cart/route");
      const items = await import("@/app/api/cart/items/route");
      expect((await cart.GET(req("/api/cart", { auth: "wrong" }))).status).toBe(401);
      expect((await cart.GET(req("/api/cart", { auth: null }))).status).toBe(401);
      const cross = req("/api/cart", { method: "DELETE", auth: null, headers: { origin: "http://evil.test", host: "app.test" } });
      expect((await cart.DELETE(cross)).status).toBe(403);
      const nul = req("/api/cart", { method: "DELETE", auth: null, headers: { origin: "null", host: "app.test" } });
      expect((await cart.DELETE(nul)).status).toBe(403);
      for (const body of ["not json", '{"dish_id":"D0001","user_id":"someone-else"}']) {
        expect((await items.POST(req("/api/cart/items", { method: "POST", body }))).status).toBe(400);
      }
    });
  });
});
