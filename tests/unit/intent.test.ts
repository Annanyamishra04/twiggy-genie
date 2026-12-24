import { describe, expect, it } from "vitest";
import { cancelIntent, mustAskAboutCancel } from "@/agent/intent";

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

describe("negated cancellations", () => {
  it.each(["dont cancel my order", "I can't cancel now", "stop, don't cancel", "order cancel nahi karna", "cancel mt karo", "cancel na karna", "order cancel nhi karna"])("%s", (m) => {
    expect(cancelIntent(m)).toBe("no");
  });
});

describe("closing na and clarification", () => {
  it.each([["Order cancel kar do na", "yes"], ["order cancel kar do na please", "yes"], ["Order cancel mat karna", "no"], ["Cancel na karna", "no"], ["order cancel na kar do", "no"], ["order cancel mat karo na", "no"], ["Don't cancel my order", "no"], ["cancel kar do na", "unclear"]])("%s", (m, want) => {
    expect(cancelIntent(m)).toBe(want);
  });
  it("asks for bare or order-related unclear requests only", () => {
    for (const m of ["cancel", "cancel it", "cancel kar do na", "should I cancel my order?"]) expect(mustAskAboutCancel(m), m).toBe(true);
    for (const m of ["cancel the paneer", "cancel my order", "don't cancel my order", "add a dosa"]) expect(mustAskAboutCancel(m), m).toBe(false);
  });
});
