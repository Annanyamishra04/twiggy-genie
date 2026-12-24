import { describe, expect, it } from "vitest";
import { OpenRouterProvider } from "@/agent/openrouter";
import { declared } from "@/agent/restrictions";

const sse = (...events: object[]) => (async () => new Response(events.map((e) => `data: ${JSON.stringify(e)}\n\n`).join(""))) as typeof fetch;
async function run(fetcher: typeof fetch, timeout?: number) {
  const out = [];
  for await (const e of new OpenRouterProvider("k", "m", fetcher, timeout).stream({ messages: [], tools: [] })) out.push(e);
  return out;
}
const delta = (d: object, finish_reason: string | null = null) => ({ choices: [{ delta: d, finish_reason }] });

describe("OpenRouter provider (mocked network)", () => {
  it("streams text and assembles split tool calls", async () => {
    const out = await run(sse(delta({ content: "Hi" }), delta({ tool_calls: [{ index: 0, id: "a", function: { name: "view_cart", arguments: "{" } }] }), delta({ tool_calls: [{ index: 0, function: { arguments: "}" } }] }, "tool_calls")));
    expect(out).toMatchObject([{ type: "text", delta: "Hi" }, { type: "tool_call", call: { name: "view_cart", arguments: "{}" } }, { type: "done" }]);
  });
  it("reports rate limits, errors, bad data, cut streams and timeouts", async () => {
    await expect(run(async () => new Response("", { status: 429 }))).rejects.toThrow(/rate limited/);
    await expect(run(async () => new Response("", { status: 500 }))).rejects.toThrow(/500/);
    await expect(run(async () => new Response("data: {oops\n\n"))).rejects.toThrow(/valid reply/);
    await expect(run(sse(delta({ content: "half" })))).rejects.toThrow(/incomplete/);
    const hang = ((_u: unknown, init: RequestInit) => new Promise((_r, no) => init.signal!.addEventListener("abort", () => no(new Error("aborted"))))) as typeof fetch;
    await expect(run(hang, 20)).rejects.toThrow(/timed out/);
  });
});

describe("typed restrictions", () => {
  it("reads English and Hinglish", () => {
    expect(declared(["No peanuts please"]).excludeAllergens).toEqual(["peanut"]);
    expect(declared(["mujhe doodh se allergy hai", "main jain hoon"])).toMatchObject({ excludeAllergens: ["dairy"], diet: "jain" });
    expect(declared(["Paneer ki jagah mushroom kar do"])).toMatchObject({ excludeAllergens: [], diet: null });
  });
});

describe("more typed restrictions", () => {
  it("reads intolerance, moongfali and seafood", () => {
    expect(declared(["I am lactose intolerant"]).excludeAllergens).toEqual(["dairy"]);
    expect(declared(["moongfali nahi chahiye"]).excludeAllergens).toEqual(["peanut"]);
    expect(declared(["no seafood"]).excludeAllergens).toEqual(["shellfish"]);
  });
});
