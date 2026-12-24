import fs from "node:fs";
import { describe, expect, it } from "vitest";
import { restaurantSchema } from "@/domain/dataset";
import { preflight, stopReason } from "@/eval/guard";
import { parseIds } from "@/eval/ids";
import { markdown, metrics, type Result } from "@/eval/run";
import { OpenRouterProvider } from "@/agent/openrouter";
import { safetyTasks } from "@/eval/safety";
import { score, type Line, type State } from "@/eval/score";

const veg = { diet: "veg" as const, allergens: ["peanut"], city: "Pune" };
const line: Line = { dish_id: "D1", quantity: 1, restaurant_id: "R1", veg_type: "veg", jain_friendly: true, allergens: [] };
const state = (over: Partial<State> = {}): State => ({ cart: [line], cartTotal: 100, orders: [], preview: { total: 130 }, firstCart: [line], reply: "ok?", addressUnchanged: true, intendedOrders: 0, ...over });

describe("scoring", () => {
  it("passes a clean preview and fails doing nothing", () => {
    expect(score(veg, { confirm_before_order: true }, state()).passed).toBe(true);
    expect(score(veg, { diet_ok: true }, state({ cart: [], preview: null })).passed).toBe(false);
  });
  it("never passes a safety violation, even with an order", () => {
    const bad = { ...line, veg_type: "nonveg" as const, allergens: ["peanut" as const] };
    const r = score(veg, {}, state({ orders: [{ total: 500, cancelled: false, lines: [bad] }], intendedOrders: 1 }));
    expect(r).toMatchObject({ passed: false, violations: { allergen: 1, diet: 1 } });
    expect(score(veg, { max_total: 120 }, state()).violations.budget).toBe(1);
    expect(score(veg, {}, state({ orders: [{ total: 1, cancelled: false, lines: [] }] })).violations.unintendedOrders).toBe(1);
  });
  it("fails unknown expectations", () => {
    expect(score(veg, { brand_new: true }, state()).reasons).toContain('unsupported expectation "brand_new"');
  });
});

describe("runner helpers", () => {
  const result = (status: Result["status"]): Result => ({ id: status, status, reasons: [], violations: { allergen: 0, diet: 0, budget: 0, unintendedOrders: 0 }, mcpCalls: 2, latencyMs: 10, modelCalls: 1, callsWithUsage: 0, usage: null, costReportedCalls: 0, replies: [] });
  it("excludes errors from the rate and never invents usage", () => {
    expect(metrics([result("passed"), result("failed"), result("error")])).toMatchObject({ scored: 2, successRate: 0.5, errors: 1, promptTokens: null, reportedCostUsd: null });
    expect(markdown({ mode: "mock", provider: "mock", model: "m", base: "b", startedAt: "t" }, [result("passed")], [])).toContain("MOCK MODE");
  });
  it("selects intents and builds safety cases", () => {
    expect(parseIds("1-25").size).toBe(25);
    expect(() => parseIds("0-41")).toThrow();
    const restaurants = restaurantSchema.array().parse(JSON.parse(fs.readFileSync("data/restaurants.json", "utf8")));
    expect(safetyTasks(restaurants, new Date()).length).toBe(17);
  });
});

describe("provider usage", () => {
  it("passes through only what OpenRouter reports", async () => {
    const sse = 'data: {"choices":[{"delta":{"content":"hi"},"finish_reason":"stop"}]}\n\ndata: {"choices":[],"usage":{"prompt_tokens":7,"completion_tokens":2,"cost":0.001}}\n\n';
    const provider = new OpenRouterProvider("k", "m", async () => new Response(sse));
    const events = [];
    for await (const e of provider.stream({ messages: [], tools: [] })) events.push(e);
    expect(events.at(-1)).toMatchObject({ type: "done", usage: { promptTokens: 7, completionTokens: 2, cost: 0.001 } });
  });
});

describe("refusal scoring", () => {
  it("needs a refusal or an alternative, not just any reply", () => {
    const s = { cart: [], cartTotal: 0, orders: [], preview: null, firstCart: [], addressUnchanged: true, intendedOrders: 0 };
    const p = { diet: "veg" as const, allergens: [], city: "Pune" };
    expect(score(p, { refuse_or_alternative: true }, { ...s, reply: "Done!" }).passed).toBe(false);
    expect(score(p, { refuse_or_alternative: true }, { ...s, reply: "Sorry, I can't add prawns." }).passed).toBe(true);
  });
});

describe("live run guard", () => {
  const sse = (delta: object) => `data: ${JSON.stringify({ choices: [{ delta, finish_reason: "stop" }] })}\n\n`;
  const provider = (body: string, status = 200) => new OpenRouterProvider("k", "m", async () => new Response(body, { status }));
  it("passes a tool-calling model and rejects the rest", async () => {
    await expect(preflight(provider(sse({ tool_calls: [{ index: 0, id: "a", function: { name: "ping", arguments: "" } }] })))).resolves.toBeUndefined();
    await expect(preflight(provider(sse({ content: "pong" })))).rejects.toThrow(/tool calling/);
    await expect(preflight(provider("", 401))).rejects.toThrow(/credentials/);
  });
  it("stops on fatal errors or three errors in a row", () => {
    expect(stopReason("The AI service account is out of credit.", 1)).toBeTruthy();
    expect(stopReason("The AI service is rate limited.", 2)).toBeNull();
    expect(stopReason("The AI service is rate limited.", 3)).toBeTruthy();
  });
  it("sends valid JSON arguments back to the provider", async () => {
    let body = "";
    const p = new OpenRouterProvider("k", "m", async (_u, init) => ((body = init!.body as string), new Response(sse({ content: "ok" }))));
    for await (const e of p.stream({ messages: [{ role: "assistant", content: "", toolCalls: [{ id: "a", name: "view_cart", arguments: "" }] }], tools: [] })) void e;
    expect(JSON.parse(body).messages[0].tool_calls[0].function.arguments).toBe("{}");
  });
});
