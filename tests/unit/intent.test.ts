import { describe, expect, it } from "vitest";
import { cancelIntent } from "@/agent/intent";

describe("cancelIntent", () => {
  it.each([
    ["yes", ["Cancel my order", "please cancel the order.", "I want to cancel my order", "mera order cancel kar do"]],
    ["no", ["Don't cancel my order", "Don’t cancel my order", "I don't want to cancel", "do not cancel", "order cancel mat karo", "cancel nahi karna"]],
    ["unclear", ["cancel", "cancel it", "should I cancel?", "can I cancel my order later if it is slow", "cancel the paneer", "what is your cancel policy"]],
    ["none", ["add a dosa"]],
  ] as const)("%s", (want, messages) => {
    for (const m of messages) expect(cancelIntent(m), m).toBe(want);
  });
});
