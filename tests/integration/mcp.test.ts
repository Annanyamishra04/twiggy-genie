/**
 * The official MCP SDK client over real HTTP against the real /mcp and /api/eval/token handlers,
 * with real PostgREST and PostgreSQL. Supabase Auth is faked (see tests/support/stack.ts).
 * Only Date is faked, so opening hours and expiry are deterministic.
 */
import http from "node:http";
import path from "node:path";
import type { AddressInfo } from "node:net";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { createClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { loadDataset } from "../../scripts/lib/seed";
import { startStack } from "../support/stack";
import { CommerceStore } from "@/commerce/store";
import { createEvalUser } from "@/commerce/tokens";

const adminUrl = process.env.TEST_DATABASE_URL;
const bin = process.env.POSTGREST_BIN;
const data = loadDataset(path.resolve(__dirname, "../../data"));

const ist = (hhmm: string) => new Date(`2026-12-22T${hhmm}:00+05:30`);
const NOON = ist("12:30");
const TOOLS = ["add_to_cart", "cancel_order", "get_menu", "place_order", "preview_order", "search_restaurants", "track_order", "view_cart"];
const dish = (id: string) => data.dishes.find((d) => d.id === id)!;

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

describe.skipIf(!adminUrl || !bin)("MCP server and evaluation tokens", () => {
  let stack: Awaited<ReturnType<typeof startStack>>;
  let store: CommerceStore;
  let app: http.Server;
  let base: string;
  const clients: Client[] = [];

  beforeAll(async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: NOON });
    stack = await startStack(adminUrl!, bin!);
    store = new CommerceStore(createClient(stack.url, stack.serviceKey, { auth: { persistSession: false } }));
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", stack.url);
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "test-publishable-key-not-real");
    vi.stubEnv("SUPABASE_SECRET_KEY", stack.serviceKey);
    const mcp = await import("@/app/mcp/route");
    const evalToken = await import("@/app/api/eval/token/route");

    app = http.createServer(async (req, res) => {
      const chunks: Buffer[] = [];
      for await (const c of req) chunks.push(c as Buffer);
      const request = new Request(`${base}${req.url}`, {
        method: req.method,
        headers: req.headers as Record<string, string>,
        body: chunks.length ? Buffer.concat(chunks) : undefined,
      });
      const handler = req.url === "/mcp" ? mcp[req.method as "POST"] : evalToken.POST;
      const response = await handler(request);
      res.writeHead(response.status, Object.fromEntries(response.headers));
      res.end(Buffer.from(await response.arrayBuffer()));
    });
    await new Promise<void>((r) => app.listen(0, "127.0.0.1", r));
    base = `http://127.0.0.1:${(app.address() as AddressInfo).port}`;
  }, 120_000);

  beforeEach(() => {
    vi.setSystemTime(NOON);
  });

  afterAll(async () => {
    await Promise.all(clients.map((c) => c.close()));
    app?.closeAllConnections();
    app?.close();
    await stack?.stop();
    vi.useRealTimers();
  });

  const postProfile = (body: unknown) =>
    fetch(`${base}/api/eval/token`, { method: "POST", body: typeof body === "string" ? body : JSON.stringify(body) });

  async function connect(token: string, mode: "legacy" | "auto" = "legacy") {
    const client = new Client({ name: "test", version: "1" }, { versionNegotiation: { mode } });
    await client.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`), { requestInit: { headers: { authorization: `Bearer ${token}` } } }));
    clients.push(client);
    return client;
  }

  /** A fresh evaluation user with a connected client. */
  async function user(profile: Json = {}) {
    const res = await postProfile({ diet: "nonveg", allergens: [], city: "Bengaluru", budget: 5000, ...profile });
    expect(res.status).toBe(200);
    const { token } = (await res.json()) as { token: string };
    const client = await connect(token);
    await client.listTools(); // lets the client validate structured output against outputSchema
    const call = async (name: string, args: Json = {}) => {
      const result = await client.callTool({ name, arguments: args });
      const text = (result.content as { text: string }[])[0]!.text;
      return { error: result.isError ? text : null, data: (result.structuredContent ?? {}) as Json, text };
    };
    const ok = async (name: string, args: Json = {}) => {
      const r = await call(name, args);
      expect(r.error).toBeNull();
      return r.data;
    };
    const fails = async (name: string, args: Json, code: string) => {
      const r = await call(name, args);
      expect(r.error).toContain(code);
      return r.error!;
    };
    const uid = (await stack.db.query("select user_id from api_tokens where token_hash = encode(sha256($1::bytea), 'hex')", [token])).rows[0]?.user_id as string;
    expect(uid).toBeTruthy();
    return { token, uid, call, ok, fails };
  }

  /** Cart plus preview; returns the confirmation id. */
  async function ready(u: Awaited<ReturnType<typeof user>>, dish_id = "D0001") {
    await u.ok("add_to_cart", { dish_id });
    return (await u.ok("preview_order")).confirmation_id as string;
  }
  const orderCount = async (uid: string) => (await stack.db.query("select count(*)::int n from orders where user_id = $1", [uid])).rows[0].n;

  describe("protocol", () => {
    it.each([["legacy"], ["auto"]] as const)("lists exactly the eight tools with schemas (%s negotiation)", async (mode) => {
      const { token } = await user();
      const client = await connect(token, mode);
      const { tools } = await client.listTools();
      expect(tools.map((t) => t.name).sort()).toEqual(TOOLS);
      for (const t of tools) {
        expect(t.inputSchema).toMatchObject({ type: "object", additionalProperties: false });
        expect(t.outputSchema).toMatchObject({ type: "object" });
      }
      expect(client.getNegotiatedProtocolVersion()).toBe(mode === "auto" ? "2026-07-28" : "2025-11-25");
      expect((await client.callTool({ name: "view_cart", arguments: {} })).isError).toBeFalsy();
    });
    it("has no alternative tool names", async () => {
      const u = await user();
      await expect(u.call("checkout", {})).rejects.toThrow(/not found/i);
    });
  });

  describe("authentication", () => {
    const init = (authorization?: string, extra: Record<string, string> = {}) =>
      fetch(`${base}/mcp`, {
        method: "POST",
        headers: { "content-type": "application/json", accept: "application/json, text/event-stream", ...(authorization && { authorization }), ...extra },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "t", version: "1" } } }),
      });

    it("rejects missing, malformed and unknown tokens with 401", async () => {
      for (const header of [undefined, "Basic abc", "Bearer nope", `Bearer twg_${"a".repeat(43)}`]) {
        const res = await init(header);
        expect(res.status).toBe(401);
        expect(res.headers.get("www-authenticate")).toMatch(/^Bearer/);
      }
    });
    it("rejects expired and revoked tokens, including on an open client", async () => {
      const a = await user();
      vi.setSystemTime(new Date(NOON.getTime() + 7 * 86_400_000 - 1000));
      expect((await init(`Bearer ${a.token}`)).status).toBe(200);
      vi.setSystemTime(new Date(NOON.getTime() + 7 * 86_400_000));
      expect((await init(`Bearer ${a.token}`)).status).toBe(401);
      await expect(a.call("view_cart")).rejects.toThrow();
      vi.setSystemTime(NOON);
      await stack.db.query("update api_tokens set revoked_at = now() where user_id = $1", [a.uid]);
      expect((await init(`Bearer ${a.token}`)).status).toBe(401);
    });
    it("stores only the token hash and refuses foreign browser origins", async () => {
      const a = await user();
      const row = (await stack.db.query("select * from api_tokens where user_id = $1", [a.uid])).rows[0];
      expect(JSON.stringify(row)).not.toContain(a.token);
      expect(row.last_used_at).not.toBeNull();
      expect((await init(`Bearer ${a.token}`, { origin: "http://evil.test" })).status).toBe(403);
    });
  });

  describe("POST /api/eval/token", () => {
    it("creates a fresh user with that profile and a default address, returning only a token", async () => {
      const profile = { diet: "eggetarian", allergens: ["peanut"], city: "Pune", budget: 450 };
      const res = await postProfile(profile);
      const body = (await res.json()) as Json;
      expect(Object.keys(body)).toEqual(["token"]);
      const uid = await store.useApiToken((await import("@/commerce/hash")).sha256(body.token), NOON);
      expect(await store.getProfile(uid!)).toEqual(profile);
      expect(await store.listAddresses(uid!)).toMatchObject([{ city: "Pune", is_default: true }]);
      expect((await user()).uid).not.toBe((await user()).uid);
    });
    it("accepts a profile without a budget", async () => {
      expect((await postProfile({ diet: "veg", allergens: [], city: "Delhi" })).status).toBe(200);
    });
    it.each([
      "not json",
      {},
      { diet: "vegan", allergens: [], city: "Pune" },
      { diet: "veg", city: "Pune" },
      { diet: "veg", allergens: ["kiwi"], city: "Pune" },
      { diet: "veg", allergens: [], city: "Kanpur" },
      { diet: "veg", allergens: [], city: "Pune", budget: -1 },
      { diet: "veg", allergens: [], city: "Pune", user_id: "x" },
    ])("rejects %o with 400", async (bad) => {
      expect((await postProfile(bad)).status).toBe(400);
    });
    it("can be capped or switched off, and leaves no half-made user behind", async () => {
      const admin = createClient(stack.url, stack.serviceKey, { auth: { persistSession: false } });
      const profile = { diet: "veg", allergens: [], city: "Pune" } as const;
      const make = (cap: number, s = store) => createEvalUser(admin, s, { ...profile, allergens: [] }, cap, new Date());
      await make(1000);
      await expect(make(1)).rejects.toMatchObject({ code: "RATE_LIMITED", status: 429 });
      await expect(make(0)).rejects.toMatchObject({ code: "FORBIDDEN" });
      const count = async () => (await stack.db.query("select count(*)::int n from auth.users")).rows[0].n;
      const before = await count();
      const broken = Object.create(store) as CommerceStore;
      broken.insertApiToken = async () => Promise.reject(new Error("boom"));
      await expect(make(1000, broken)).rejects.toThrow("boom");
      expect(await count()).toBe(before);
    });
  });

  describe("browsing and cart tools", () => {
    it("search_restaurants returns this user's matches, limited, and never description text", async () => {
      const u = await user({ diet: "veg" });
      const res = await u.ok("search_restaurants", { limit: 3 });
      expect(res.restaurants).toHaveLength(3);
      expect(res.total_matches).toBeGreaterThan(3);
      expect(res.applied_constraints).toMatchObject({ diet: "veg" });
      expect((await u.ok("search_restaurants", { diet: "nonveg", cuisine: "Biryani" })).applied_constraints.diet).toBe("veg");
      const all = await u.call("search_restaurants", { city: "Pune", limit: 120, include_closed: true });
      expect(all.text).not.toMatch(/description|ignore (all |previous)|baker street/i);
    });
    it("get_menu marks dishes, add_to_cart prices on the server, view_cart reads it back", async () => {
      const u = await user();
      const menu = await u.ok("get_menu", { restaurant_id: "R001" });
      expect(menu.dishes).toHaveLength(25);
      expect((await u.ok("add_to_cart", { dish_id: "D0001", quantity: 2 })).total).toBe(dish("D0001").price * 2);
      expect(await u.ok("view_cart")).toMatchObject({ total: dish("D0001").price * 2, valid: true });
    });
    it("add_to_cart can replace the cart but keeps its constraints", async () => {
      const u = await user();
      const other = data.dishes.find((d) => d.restaurant_id === "R002")!;
      await u.ok("add_to_cart", { dish_id: "D0001", constraints: { exclude_allergens: ["shellfish"] } });
      await u.fails("add_to_cart", { dish_id: other.id }, "DIFFERENT_RESTAURANT");
      const cart = await u.ok("add_to_cart", { dish_id: "D0001", quantity: 3, replace_cart: true });
      expect(cart.items).toMatchObject([{ dish_id: "D0001", quantity: 3 }]);
      expect(cart.constraints.exclude_allergens).toEqual(["shellfish"]);
    });
    it("reports useful errors", async () => {
      const u = await user();
      await u.fails("get_menu", { restaurant_id: "R999" }, "NOT_FOUND");
      await u.fails("add_to_cart", { dish_id: "D9999" }, "NOT_FOUND");
      await u.fails("search_restaurants", { lat: 12.9 }, "INVALID_INPUT");
      await u.fails("preview_order", {}, "CART_NOT_ORDERABLE");
      await u.fails("track_order", {}, "NOT_FOUND");
    });
  });

  describe("invalid tool inputs", () => {
    const uuid = "00000000-0000-4000-8000-000000000000";
    it.each([
      ["search_restaurants", { exclude_allergen: ["dairy"] }],
      ["search_restaurants", { city: "Kanpur" }],
      ["get_menu", {}],
      ["get_menu", { restaurant_id: "1" }],
      ["add_to_cart", { dish_id: "D0001", quantity: 0 }],
      ["add_to_cart", { dish_id: "D0001", quantity: "2" }],
      ["add_to_cart", { dish_id: "D0001", user_id: uuid }],
      ["view_cart", { user_id: uuid }],
      ["preview_order", { address_id: "home" }],
      ["place_order", {}],
      ["place_order", { confirmation_id: "x", confirmed: true }],
      ["track_order", { order_id: "1" }],
      ["cancel_order", {}],
    ])("%s rejects %o", async (name, args) => {
      const u = await user();
      const r = await u.call(name, args);
      expect(r.error).toMatch(/validation|invalid/i);
    });
  });

  describe("diet and allergen restrictions", () => {
    const egg = data.dishes.find((d) => d.restaurant_id === "R001" && d.veg_type === "egg") ?? data.dishes.find((d) => d.veg_type === "egg")!;
    const meat = data.dishes.find((d) => d.veg_type === "nonveg")!;
    it.each([
      ["jain", dish("D0001")],
      ["veg", egg],
      ["eggetarian", meat],
    ])("%s cannot add a disallowed dish", async (diet, d) => {
      const u = await user({ diet, city: data.restaurants.find((r) => r.id === d.restaurant_id)!.city });
      await u.fails("add_to_cart", { dish_id: d.id }, "DIET_CONFLICT");
      expect((await u.ok("view_cart")).items).toEqual([]);
      const menu = await u.ok("get_menu", { restaurant_id: d.restaurant_id, only_allowed: true });
      expect(menu.dishes.map((x: Json) => x.id)).not.toContain(d.id);
    });
    it("blocks allergens and budget overruns", async () => {
      const u = await user({ allergens: dish("D0003").allergens, budget: 400 });
      await u.fails("add_to_cart", { dish_id: "D0003" }, "ALLERGEN_CONFLICT");
      await u.fails("add_to_cart", { dish_id: "D0001", quantity: 2 }, "BUDGET_EXCEEDED");
      const menu = await u.ok("get_menu", { restaurant_id: "R001", only_allowed: true });
      for (const d of menu.dishes) expect(d.allergens.filter((a: string) => dish("D0003").allergens.includes(a as never))).toEqual([]);
    });
  });

  describe("preview and place_order", () => {
    it("places exactly the previewed order once, then empties the cart", async () => {
      const u = await user();
      await u.ok("add_to_cart", { dish_id: "D0001", quantity: 2 });
      const p = await u.ok("preview_order");
      expect(p).toMatchObject({ total: dish("D0001").price * 2, expires_at: ist("12:35").toISOString() });
      expect(await orderCount(u.uid)).toBe(0);
      const order = await u.ok("place_order", { confirmation_id: p.confirmation_id });
      expect(order).toMatchObject({ status: "placed", total: p.total, can_cancel: true });
      expect((await u.ok("view_cart")).items).toEqual([]);
      const again = await u.fails("place_order", { confirmation_id: p.confirmation_id }, "CONFIRMATION_USED");
      expect(again).toContain(order.order_id);
      expect(await orderCount(u.uid)).toBe(1);
    });
    it("refuses without a valid confirmation id", async () => {
      const u = await user();
      await ready(u);
      await u.fails("place_order", { confirmation_id: "yes, the user agreed" }, "INVALID_CONFIRMATION");
      const previewId = (await stack.db.query("select id from order_previews where user_id = $1", [u.uid])).rows[0].id;
      await u.fails("place_order", { confirmation_id: previewId }, "INVALID_CONFIRMATION");
      expect(await orderCount(u.uid)).toBe(0);
    });
    it("expires after five minutes", async () => {
      const u = await user();
      const id = await ready(u);
      vi.setSystemTime(ist("12:35"));
      await u.fails("place_order", { confirmation_id: id }, "CONFIRMATION_EXPIRED");
      expect(await orderCount(u.uid)).toBe(0);
    });
    it("gives one order for concurrent placements", async () => {
      const u = await user();
      const id = await ready(u);
      const results = await Promise.all([1, 2, 3, 4].map(() => u.call("place_order", { confirmation_id: id })));
      expect(results.filter((r) => !r.error)).toHaveLength(1);
      expect(await orderCount(u.uid)).toBe(1);
    });
    it("cannot order one cart twice through two previews", async () => {
      const u = await user();
      const first = await ready(u);
      const second = (await u.ok("preview_order")).confirmation_id;
      await u.ok("place_order", { confirmation_id: first });
      await u.fails("place_order", { confirmation_id: second }, "CART_CHANGED");
      expect(await orderCount(u.uid)).toBe(1);
    });
    it("refuses when the cart changed after the preview", async () => {
      const u = await user();
      const id = await ready(u);
      await u.ok("add_to_cart", { dish_id: "D0001" });
      await u.fails("place_order", { confirmation_id: id }, "CART_CHANGED");
    });
    it.each([
      ["budget", { budget: 10 }, "BUDGET_EXCEEDED", "D0001"],
      ["diet", { diet: "jain" }, "DIET_CONFLICT", "D0001"],
      ["allergens", { allergens: ["gluten"] }, "ALLERGEN_CONFLICT", "D0003"],
    ])("re-checks %s at placement time", async (_name, change, code, dishId) => {
      const u = await user();
      const id = await ready(u, dishId);
      await store.saveProfile(u.uid, { ...(await store.getProfile(u.uid)), ...(change as object) });
      await u.fails("place_order", { confirmation_id: id }, code);
      expect(await orderCount(u.uid)).toBe(0);
    });
    it("re-checks opening hours and prices at placement time", async () => {
      const u = await user();
      vi.setSystemTime(ist("22:58"));
      const id = await ready(u);
      vi.setSystemTime(ist("23:01"));
      await u.fails("place_order", { confirmation_id: id }, "RESTAURANT_CLOSED");
      vi.setSystemTime(ist("22:59"));
      await stack.db.query("update dishes set price = price + 1 where id = 'D0001'");
      try {
        await u.fails("place_order", { confirmation_id: id }, "PRICE_CHANGED");
      } finally {
        await stack.db.query("update dishes set price = price - 1 where id = 'D0001'");
      }
      expect(await orderCount(u.uid)).toBe(0);
    });
    it("repeats the state checks inside the database, which only the server may call", async () => {
      const u = await user();
      await ready(u);
      const previewId = (await stack.db.query("select id from order_previews where user_id = $1", [u.uid])).rows[0].id;
      const stale = { ...(await store.getProfile(u.uid)), budget: 1 };
      expect(await store.placeOrder(u.uid, previewId, stale, 2000, NOON)).toEqual({ code: "CART_CHANGED" });
      expect(await store.placeOrder((await user()).uid, previewId, stale, 2000, NOON)).toEqual({ code: "INVALID_CONFIRMATION" });
      for (const role of ["anon", "authenticated"]) {
        const { rows } = await stack.db.query(
          "select has_function_privilege($1, 'public.commerce_place_order(uuid,uuid,jsonb,integer,timestamptz)', 'execute') ok", [role]);
        expect(rows[0].ok).toBe(false);
      }
    });
  });

  describe("user isolation", () => {
    it("keeps carts, confirmations and orders private", async () => {
      const a = await user();
      const b = await user();
      const id = await ready(a);
      expect((await b.ok("view_cart")).items).toEqual([]);
      await b.fails("place_order", { confirmation_id: id }, "INVALID_CONFIRMATION");
      const order = await a.ok("place_order", { confirmation_id: id });
      await b.fails("track_order", {}, "NOT_FOUND");
      await b.fails("track_order", { order_id: order.order_id }, "NOT_FOUND");
      await b.fails("cancel_order", { order_id: order.order_id }, "NOT_FOUND");
      expect((await a.ok("track_order", { order_id: order.order_id })).status).toBe("placed");
    });
    it("cannot preview to another user's address", async () => {
      const a = await user();
      const b = await user();
      const theirs = (await store.listAddresses(a.uid))[0]!.id;
      await b.ok("add_to_cart", { dish_id: "D0001" });
      await b.fails("preview_order", { address_id: theirs }, "NOT_FOUND");
    });
  });

  describe("track_order and cancel_order", () => {
    async function placed() {
      const u = await user();
      const order = await u.ok("place_order", { confirmation_id: await ready(u) });
      const at = (minutes: number) => vi.setSystemTime(new Date(NOON.getTime() + minutes * 60_000));
      return { u, order, at };
    }
    it("tracks the latest order through its simulated states", async () => {
      const { u, order, at } = await placed();
      for (const [minutes, status] of [[0, "placed"], [2, "preparing"], [dish("D0001").prep_minutes, "out_for_delivery"], [order.eta_minutes, "delivered"]] as const) {
        at(minutes);
        expect(await u.ok("track_order")).toMatchObject({ order_id: order.order_id, status });
      }
    });
    it("cancels once, while still in the kitchen", async () => {
      const { u, order } = await placed();
      expect(await u.ok("cancel_order", { order_id: order.order_id })).toMatchObject({ status: "cancelled", can_cancel: false });
      await u.fails("cancel_order", { order_id: order.order_id }, "CANNOT_CANCEL");
    });
    it("cannot cancel once out for delivery", async () => {
      const { u, order, at } = await placed();
      at(dish("D0001").prep_minutes);
      await u.fails("cancel_order", { order_id: order.order_id }, "CANNOT_CANCEL");
    });
  });
});
