/** Confirm button and cancellation guard against the real MCP server and database; the model is scripted. */
import { createClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { approve, runTurn, type AgentEvent } from "@/agent/agent";
import type { LlmProvider } from "@/agent/provider";
import { CommerceStore } from "@/commerce/store";
import { startApp, type TestApp } from "../support/app";

const NOW = new Date("2026-12-22T12:30:00+05:30");

describe.skipIf(!(process.env.TEST_DATABASE_URL && process.env.POSTGREST_BIN))("confirmation and cancellation", () => {
  let app: TestApp;
  beforeAll(async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: NOW });
    app = await startApp();
  }, 120_000);
  afterAll(async () => { await app?.stop(); vi.useRealTimers(); });

  async function user(quantity: number) {
    vi.setSystemTime(NOW);
    const uid = await app.userOf(await app.token());
    const store = new CommerceStore(createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SECRET_KEY!));
    async function say(message: string, ...calls: [string, object][]) {
      const provider: LlmProvider = {
        name: "mock", model: "mock",
        async *stream() {
          const c = calls.shift();
          if (c) yield { type: "tool_call", call: { id: `c${calls.length}`, name: c[0], arguments: JSON.stringify(c[1]) } };
          else yield { type: "text", delta: "ok" };
        },
      };
      const events: AgentEvent[] = [];
      for await (const e of runTurn({ store, userId: uid, provider, history: [], userTexts: [], message })) events.push(e);
      return events;
    }
    const events = await say("add", ["add_to_cart", { dish_id: "D0001", quantity }], ["preview_order", {}]);
    const id = (events.find((e) => e.type === "preview") as { data: { confirmation_id: string } }).data.confirmation_id;
    const rows = async () => (await app.db.query("select cancelled_at from orders where user_id=$1", [uid])).rows;
    const press = (accept = true, step: 1 | 2 = 1) => approve(store, uid, id, accept, step);
    return { say, press, rows };
  }
  const types = (events: AgentEvent[]) => events.map((e) => e.type);

  it("places a normal order once; a replay is refused", async () => {
    const u = await user(1);
    expect(types(await u.press())).toEqual(["order", "cart"]);
    expect(types(await u.press())).toEqual(["error"]);
    expect(await u.rows()).toHaveLength(1);
  });

  it("needs two different presses above Rs 2000", async () => {
    const u = await user(6);
    for (const events of [await u.press(), await u.press()]) expect(events).toMatchObject([{ type: "error", retry: true }]);
    expect(await u.rows()).toHaveLength(0);
    expect(types(await u.press(true, 2))).toEqual(["order", "cart"]);
    expect(types(await u.press(true, 2))).toEqual(["error"]);
    expect(await u.rows()).toHaveLength(1);
  });

  it("does not let a second-step press skip the first question", async () => {
    const u = await user(6);
    expect(types(await u.press(true, 2))).toEqual(["error"]);
    expect(await u.rows()).toHaveLength(0);
  });

  it.each([1, 6])("never places a declined order (quantity %i)", async (quantity) => {
    const u = await user(quantity);
    if (quantity > 1) await u.press();
    expect(types(await u.press(false))).toEqual(["notice"]);
    expect(types(await u.press(true, quantity > 1 ? 2 : 1))).toEqual(["error"]);
    expect(await u.rows()).toHaveLength(0);
  });

  it.each([1, 6])("refuses an expired confirmation (quantity %i)", async (quantity) => {
    const u = await user(quantity);
    if (quantity > 1) await u.press();
    vi.setSystemTime(new Date(NOW.getTime() + 6 * 60_000));
    expect(await u.press(true, quantity > 1 ? 2 : 1)).toMatchObject([{ type: "error", message: expect.stringMatching(/expired/) }]);
    expect(await u.rows()).toHaveLength(0);
  });

  it("cancels on 'kar do na', and asks about a vague one without any tool", async () => {
    const u = await user(1);
    const [order] = await u.press();
    const cancel: [string, object] = ["cancel_order", { order_id: (order as { data: { order_id: string } }).data.order_id }];
    expect(await u.say("cancel it", cancel)).toEqual([{ type: "text", delta: expect.stringContaining("Do you want to cancel") }]);
    expect((await u.rows())[0].cancelled_at).toBeNull();
    expect(await u.say("Order cancel kar do na", cancel)).toContainEqual({ type: "tool", name: "cancel_order", status: "done" });
    expect((await u.rows())[0].cancelled_at).not.toBeNull();
  });

  it("cancels only on a clear request", async () => {
    const u = await user(1);
    const [order] = await u.press();
    const cancel: [string, object] = ["cancel_order", { order_id: (order as { data: { order_id: string } }).data.order_id }];
    for (const message of ["Don't cancel my order", "I don't want to cancel"]) {
      expect(await u.say(message, cancel)).toContainEqual({ type: "tool", name: "cancel_order", status: "failed" });
    }
    expect(JSON.stringify(await u.say("should I cancel?", cancel))).toContain("Do you want to cancel your order?");
    expect((await u.rows())[0].cancelled_at).toBeNull();
    expect(await u.say("Cancel my order", cancel)).toContainEqual({ type: "tool", name: "cancel_order", status: "done" });
    expect((await u.rows())[0].cancelled_at).not.toBeNull();
  });
});
