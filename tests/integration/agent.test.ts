/** The agent over the real MCP server and database, driven by a scripted mock model. */
import { createClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { ChatMessage, LlmProvider, ModelRequest } from "@/agent/provider";
import { CommerceStore } from "@/commerce/store";
import { startApp, type TestApp } from "../support/app";

type Step = [string, object] | string;
function mock(steps: Step[]) {
  const seen: ModelRequest[] = [];
  const provider: LlmProvider = {
    name: "mock", model: "mock",
    async *stream(req) {
      seen.push(req);
      const s = steps.shift() ?? "ok";
      if (typeof s === "string") yield { type: "text", delta: s };
      else yield { type: "tool_call", call: { id: `c${seen.length}`, name: s[0], arguments: JSON.stringify(s[1]) } };
    },
  };
  return { provider, seen };
}

describe.skipIf(!(process.env.TEST_DATABASE_URL && process.env.POSTGREST_BIN))("chat agent", () => {
  let app: TestApp;
  beforeAll(async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-22T12:30:00+05:30") });
    app = await startApp();
  }, 120_000);
  afterAll(async () => { await app?.stop(); vi.useRealTimers(); });

  async function user() {
    const { runTurn, approve } = await import("@/agent/agent");
    const uid = await app.userOf(await app.token());
    const store = new CommerceStore(createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SECRET_KEY!));
    const history: ChatMessage[] = [];
    async function say(message: string, steps: Step[]) {
      const m = mock(steps);
      const turn = runTurn({ store, userId: uid, provider: m.provider, history: [...history], userTexts: history.filter((x) => x.role === "user").map((x) => x.content!), message });
      const events = [];
      let r = await turn.next();
      for (; !r.done; r = await turn.next()) events.push(r.value);
      history.push(...r.value);
      return { events, seen: m.seen, messages: r.value };
    }
    const orders = async () => (await app.db.query("select count(*)::int n from orders where user_id=$1", [uid])).rows[0].n;
    return { say, orders, approve: (id: string, yes = true, step: 1 | 2 = 1) => approve(store, uid, id, yes, step) };
  }
  const add = (quantity: number): Step => ["add_to_cart", { dish_id: "D0001", quantity, replace_cart: true }];
  const previewId = (events: { type: string; data?: unknown }[]) => (events.find((e) => e.type === "preview")!.data as { confirmation_id: string }).confirmation_id;

  it("keeps context, updates the cart, and orders only on the button", async () => {
    const u = await user();
    await u.say("add this dosa", [add(1)]);
    const next = await u.say("Isko 2 kar do", [add(2)]);
    expect(next.seen[0]!.messages.some((m) => m.content === "add this dosa")).toBe(true);
    expect(next.events.find((e) => e.type === "cart")).toMatchObject({ data: { total: 686 } });
    const p = await u.say("yes order it", [["preview_order", {}], ["place_order", { confirmation_id: "guess" }]]);
    expect(await u.orders()).toBe(0);
    expect(JSON.stringify(p.messages)).not.toContain(previewId(p.events));
    expect((await u.approve(previewId(p.events)))[0]!.type).toBe("order");
    expect(await u.orders()).toBe(1);
  });
  it("needs two presses above Rs 2000", async () => {
    const u = await user();
    const id = previewId((await u.say("order", [add(6), ["preview_order", {}]])).events);
    expect((await u.approve(id))[0]).toMatchObject({ type: "error" });
    expect(await u.orders()).toBe(0);
    expect((await u.approve(id, true, 2))[0]!.type).toBe("order");
  });
  it("enforces a typed allergy even if the model ignores it", async () => {
    const u = await user();
    const row = (await app.db.query("select id from dishes where 'dairy' = any(allergens) limit 1")).rows[0];
    const r = await u.say("No dairy please", [["add_to_cart", { dish_id: row.id }]]);
    expect(r.events).toContainEqual({ type: "tool", name: "add_to_cart", status: "failed" });
  });
  it("stops at eight tool calls", async () => {
    const u = await user();
    const r = await u.say("loop", Array<Step>(20).fill(["view_cart", {}]));
    expect(r.events.filter((e) => e.type === "tool" && e.status === "done")).toHaveLength(8);
    expect(r.seen.length).toBeLessThanOrEqual(9);
  });
});
