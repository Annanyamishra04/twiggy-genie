import { z } from "zod";

/**
 * Environment validation. Pure parse functions take a plain object so they can be unit tested;
 * the get* helpers read process.env lazily and cache the result.
 *
 * Supabase renamed its keys (anon/service_role -> publishable/secret). Both names are accepted.
 */

const emptyToUndefined = (v: unknown) => (typeof v === "string" && v.trim() === "" ? undefined : v);
const optionalString = z.preprocess(emptyToUndefined, z.string().min(1).optional());

export const AI_PROVIDERS = ["none", "openrouter", "gemini"] as const;
export type AiProviderName = (typeof AI_PROVIDERS)[number];

const publicSchema = z.object({
  url: z.url(),
  publishableKey: z.string().min(20, "looks too short to be a Supabase key"),
});

const serverSchema = z
  .object({
    secretKey: z.string().min(20, "looks too short to be a Supabase key"),
    databaseUrl: optionalString,
    /** true: place_order works only with clients that can ask the person (MCP elicitation). */
    requireClientApproval: z.preprocess(emptyToUndefined, z.enum(["true", "false"]).default("false")).transform((v) => v === "true"),
    /** Cap on POST /api/eval/token per rolling hour. 0 switches the endpoint off. */
    chatPerMinute: z.preprocess(emptyToUndefined, z.coerce.number().int().min(0).default(10)),
    chatPerDay: z.preprocess(emptyToUndefined, z.coerce.number().int().min(0).default(200)),
    evalTokensPerHour: z.preprocess(emptyToUndefined, z.coerce.number().int().min(0).default(300)),
    aiProvider: z.preprocess(emptyToUndefined, z.enum(AI_PROVIDERS).default("none")),
    aiModel: optionalString,
    openrouterApiKey: optionalString,
    geminiApiKey: optionalString,
  })
  .superRefine((v, ctx) => {
    if (v.aiProvider === "openrouter" && !v.openrouterApiKey) {
      ctx.addIssue({ code: "custom", path: ["openrouterApiKey"], message: "required when AI_PROVIDER=openrouter" });
    }
    if (v.aiProvider === "gemini" && !v.geminiApiKey) {
      ctx.addIssue({ code: "custom", path: ["geminiApiKey"], message: "required when AI_PROVIDER=gemini" });
    }
    if (v.aiProvider !== "none" && !v.aiModel) {
      ctx.addIssue({ code: "custom", path: ["aiModel"], message: "AI_MODEL is required when a provider is selected" });
    }
  });

export type PublicEnv = z.infer<typeof publicSchema>;
export type ServerEnv = z.infer<typeof serverSchema>;
export type RawEnv = Record<string, string | undefined>;

export class EnvError extends Error {
  constructor(scope: string, issues: string[]) {
    super(`Invalid ${scope} environment:\n - ${issues.join("\n - ")}\nSee .env.example.`);
    this.name = "EnvError";
  }
}

function formatIssues(error: z.ZodError): string[] {
  return error.issues.map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`);
}

export function parsePublicEnv(raw: RawEnv): PublicEnv {
  const result = publicSchema.safeParse({
    url: raw.NEXT_PUBLIC_SUPABASE_URL,
    publishableKey: raw.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY || raw.NEXT_PUBLIC_SUPABASE_ANON_KEY,
  });
  if (!result.success) {
    throw new EnvError("public", formatIssues(result.error).map((m) => m.replace("url", "NEXT_PUBLIC_SUPABASE_URL").replace("publishableKey", "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY")));
  }
  return result.data;
}

export function parseServerEnv(raw: RawEnv): ServerEnv {
  const result = serverSchema.safeParse({
    secretKey: raw.SUPABASE_SECRET_KEY || raw.SUPABASE_SERVICE_ROLE_KEY,
    databaseUrl: raw.DATABASE_URL,
    requireClientApproval: raw.REQUIRE_CLIENT_APPROVAL,
    chatPerMinute: raw.CHAT_MESSAGES_PER_MINUTE,
    chatPerDay: raw.CHAT_MESSAGES_PER_DAY,
    evalTokensPerHour: raw.EVAL_TOKENS_PER_HOUR,
    aiProvider: raw.AI_PROVIDER,
    aiModel: (raw.AI_PROVIDER === "openrouter" && raw.OPENROUTER_MODEL) || raw.AI_MODEL,
    openrouterApiKey: raw.OPENROUTER_API_KEY,
    geminiApiKey: raw.GEMINI_API_KEY,
  });
  if (!result.success) throw new EnvError("server", formatIssues(result.error));
  return result.data;
}

let publicCache: PublicEnv | undefined;
let serverCache: ServerEnv | undefined;

export function getPublicEnv(): PublicEnv {
  // Next.js only inlines NEXT_PUBLIC_* when they are referenced literally, so list them explicitly.
  publicCache ??= parsePublicEnv({
    NEXT_PUBLIC_SUPABASE_URL: process.env.NEXT_PUBLIC_SUPABASE_URL,
    NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
    NEXT_PUBLIC_SUPABASE_ANON_KEY: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
  });
  return publicCache;
}

export function getServerEnv(): ServerEnv {
  serverCache ??= parseServerEnv(process.env);
  return serverCache;
}

/** True when the public Supabase settings are present and valid. Never throws. */
export function isSupabaseConfigured(): boolean {
  try {
    getPublicEnv();
    return true;
  } catch {
    return false;
  }
}
