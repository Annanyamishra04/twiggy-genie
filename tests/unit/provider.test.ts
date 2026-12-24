import { describe, expect, it } from "vitest";
import { ProviderNotAvailableError } from "@/agent/provider";
import { createProvider } from "@/agent/registry";

describe("createProvider", () => {
  it("returns a disabled provider for 'none' whose stream fails clearly", async () => {
    const p = createProvider("none");
    expect(p.name).toBe("none");
    await expect(async () => {
      for await (const _ of p.stream({ messages: [], tools: [] })) void _;
    }).rejects.toBeInstanceOf(ProviderNotAvailableError);
  });

  it("does not pretend openrouter or gemini exist yet", () => {
    expect(() => createProvider("openrouter")).toThrow(ProviderNotAvailableError);
    expect(() => createProvider("gemini")).toThrow(/Phase 4/);
  });
});
