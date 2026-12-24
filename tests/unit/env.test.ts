import { describe, expect, it } from "vitest";
import { EnvError, parsePublicEnv, parseServerEnv } from "@/config/env";

const KEY = "k".repeat(40);

describe("parsePublicEnv", () => {
  it("accepts the publishable key name", () => {
    const env = parsePublicEnv({ NEXT_PUBLIC_SUPABASE_URL: "https://abc.supabase.co", NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: KEY });
    expect(env.url).toBe("https://abc.supabase.co");
  });

  it("accepts the legacy anon key name", () => {
    expect(parsePublicEnv({ NEXT_PUBLIC_SUPABASE_URL: "https://abc.supabase.co", NEXT_PUBLIC_SUPABASE_ANON_KEY: KEY }).publishableKey).toBe(KEY);
  });

  it("throws a readable EnvError when values are missing", () => {
    expect(() => parsePublicEnv({})).toThrow(EnvError);
  });
});

describe("parseServerEnv", () => {
  it("defaults to no AI provider", () => {
    expect(parseServerEnv({ SUPABASE_SECRET_KEY: KEY }).aiProvider).toBe("none");
  });

  it("treats empty strings as unset", () => {
    const env = parseServerEnv({ SUPABASE_SECRET_KEY: KEY, AI_PROVIDER: "", AI_MODEL: "", DATABASE_URL: "" });
    expect(env.aiProvider).toBe("none");
    expect(env.aiModel).toBeUndefined();
  });

  it("requires an API key and model when a provider is chosen", () => {
    expect(() => parseServerEnv({ SUPABASE_SECRET_KEY: KEY, AI_PROVIDER: "openrouter" })).toThrow(/OPENROUTER_API_KEY|openrouterApiKey/);
    expect(() => parseServerEnv({ SUPABASE_SECRET_KEY: KEY, AI_PROVIDER: "openrouter", OPENROUTER_API_KEY: "x" })).toThrow(/AI_MODEL/);
    expect(parseServerEnv({ SUPABASE_SECRET_KEY: KEY, AI_PROVIDER: "openrouter", OPENROUTER_API_KEY: "x", AI_MODEL: "m" }).aiProvider).toBe("openrouter");
  });

  it("rejects an unknown provider", () => {
    expect(() => parseServerEnv({ SUPABASE_SECRET_KEY: KEY, AI_PROVIDER: "other" })).toThrow(EnvError);
  });

  it("does not echo secret values in error messages", () => {
    try {
      parseServerEnv({ SUPABASE_SECRET_KEY: "short-secret" });
    } catch (e) {
      expect((e as Error).message).not.toContain("short-secret");
    }
  });
});
