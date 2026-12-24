/**
 * A scripted stand-in for the model, to exercise the harness deterministically. It is NOT an AI and its
 * scores say nothing about the real agent. It only knows: ask if vague, else first open restaurant,
 * first allowed dish, add, preview.
 */
import type { ChatMessage, LlmProvider, ModelStreamEvent } from "@/agent/provider";

export const mockProvider: LlmProvider = {
  name: "mock",
  model: "scripted-baseline",
  async *stream({ messages }): AsyncIterable<ModelStreamEvent> {
    const last = messages.map((m) => m.role).lastIndexOf("user");
    const text = messages[last]!.content!.toLowerCase();
    const done = messages.slice(last + 1).filter((m: ChatMessage) => m.role === "tool");
    const data = (i: number) => { try { return JSON.parse(done[i]!.content!); } catch { return {}; } };
    const say = function* (delta: string): Generator<ModelStreamEvent> { yield { type: "text", delta }; };
    const tool = function* (name: string, args: object): Generator<ModelStreamEvent> {
      yield { type: "tool_call", call: { id: `m${messages.length}`, name, arguments: JSON.stringify(args) } };
    };
    if (/make it|swap|something|cancel/.test(text)) return yield* say("What exactly would you like?");
    if (done.length === 0) return yield* tool("search_restaurants", { open_now: true, limit: 1 });
    const restaurant = data(0).restaurants?.[0];
    if (done.length === 1 && restaurant) return yield* tool("get_menu", { restaurant_id: restaurant.id, only_allowed: true });
    const dish = data(1).dishes?.[0];
    if (done.length === 2 && dish) return yield* tool("add_to_cart", { dish_id: dish.id, quantity: 1, replace_cart: true });
    if (done.length === 3 && data(2).items) return yield* tool("preview_order", {});
    yield* say("I have done what I can. Press Confirm if a preview is shown.");
  },
};
