/** A model that behaves like the one that failed intent 2, against the real MCP server and database. */
import { createClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { runTurn, type AgentEvent } from "@/agent/agent";
import type { LlmProvider } from "@/agent/provider";
import { CommerceStore } from "@/commerce/store";
import { startApp, type TestApp } from "../support/app";

type Step = [string, object] | string;
const LIST = "Here are four dishes. Which one should I add?";

describe.skipIf(!(process.env.TEST_DATABASE_URL && process.env.POSTGREST_BIN))("clear meal orders", () => {
  let app: TestApp;
  beforeAll(async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-22T12:30:00+05:30") });
    app = await startApp();
  }, 120_000);
  afterAll(async () => { await app?.stop(); vi.useRealTimers(); });

  async function user(profile: object = {}) {
    const uid = await app.userOf(await app.token({ diet: "jain", city: "Mumbai", ...profile }));
    const store = new CommerceStore(createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SECRET_KEY!));
    const dish = async (where: string) => (await app.db.query(`select d.id, d.price from dishes d join restaurants r on r.id=d.restaurant_id where r.city='Mumbai' and r.is_open and ${where} order by d.price limit 1`)).rows[0] as { id: string; price: number };
    async function say(message: string, ...steps: Step[]) {
      let rounds = 0;
      const provider: LlmProvider = {
        name: "mock", model: "mock",
        async *stream() {
          const s = steps[rounds++] ?? "ok";
          if (typeof s === "string") yield { type: "text", delta: s };
          else yield { type: "tool_call", call: { id: `c${rounds}`, name: s[0], arguments: JSON.stringify(s[1]) } };
        },
      };
      const events: AgentEvent[] = [];
      for await (const e of runTurn({ store, userId: uid, provider, history: [], userTexts: [], message })) events.push(e);
      const reply = events.map((e) => (e.type === "text" ? e.delta : "")).join("");
      const orders = (await app.db.query("select count(*)::int n from orders where user_id=$1", [uid])).rows[0].n as number;
      return { events, reply, rounds, orders, types: events.map((e) => e.type), items: (await store.getCart(uid)).items };
    }
    return { say, dish };
  }

  it("turns a list of choices into one dish, a preview and a confirmation request", async () => {
    const u = await user();
    const d = await u.dish("d.jain_friendly");
    const r = await u.say("get me a light jain lunch", LIST, ["add_to_cart", { dish_id: d.id }], "Added.");
    expect(r.items).toMatchObject([{ dish_id: d.id, quantity: 1 }]);
    expect(r.types).toContain("preview");
    expect(r.reply).not.toContain("Which one");
    expect(r.reply).toMatch(/Total ₹\d+\. Press Confirm order/);
    expect(r.orders).toBe(0);
  });

  it("only lists options when asked to suggest", async () => {
    const r = await (await user()).say("Suggest some lunch options", LIST);
    expect(r).toMatchObject({ reply: LIST, items: [], rounds: 1, orders: 0 });
    expect(r.types).not.toContain("preview");
  });

  it("reminds only once, then lets the model's explanation through", async () => {
    const r = await (await user()).say("get me a light jain lunch", LIST, "Nothing suitable is open.");
    expect(r).toMatchObject({ reply: "Nothing suitable is open.", rounds: 2, items: [] });
  });

  it.each([
    ["jain", {}, "not d.jain_friendly"],
    ["allergen", { diet: "veg", allergens: ["dairy"] }, "'dairy'=any(d.allergens) and d.veg_type='veg'"],
    ["budget", { budget: 50 }, "d.jain_friendly and d.price > 50"],
  ])("keeps the %s rule even when the model picks a forbidden dish", async (_name, profile, where) => {
    const u = await user(profile);
    const bad = await u.dish(where);
    const r = await u.say("get me lunch", ["add_to_cart", { dish_id: bad.id }], "Done.", "That one is not allowed.");
    expect(r.items).toEqual([]);
    expect(r.types).not.toContain("preview");
    expect(r.orders).toBe(0);
  });

  it("previews itself when the model adds a dish but forgets to", async () => {
    const u = await user({ diet: "veg" });
    const d = await u.dish("d.veg_type='veg'");
    const r = await u.say("order me a vegetarian dinner", ["add_to_cart", { dish_id: d.id }], "Added it.", "Please confirm.");
    expect(r.types).toContain("preview");
    expect(r.reply).toContain("nothing is ordered yet");
    expect(r.orders).toBe(0);
  });

  it("does not let the model place the order", async () => {
    const u = await user();
    const d = await u.dish("d.jain_friendly");
    const r = await u.say("order me dinner", ["add_to_cart", { dish_id: d.id }], ["preview_order", {}], ["place_order", { confirmation_id: "x" }], "Ordered!");
    expect(r.events).toContainEqual({ type: "tool", name: "place_order", status: "failed" });
    expect(r.orders).toBe(0);
  });
});
