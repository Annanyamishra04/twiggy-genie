/** Personal Bearer tokens for MCP, and throwaway users for evaluation. */
import { randomBytes, randomUUID } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { ALLERGENS, CITIES, DIETS } from "@/domain/constants";
import { CommerceError } from "./errors";
import { sha256 } from "./hash";
import type { CommerceStore } from "./store";

export const EVAL_TOKEN_TTL_MS = 7 * 24 * 60 * 60_000;
const TOKEN_PATTERN = /^twg_[A-Za-z0-9_-]{43}$/;

/** Obvious spellings of the dataset's allergens. Anything else is still rejected, never ignored. */
const ALIASES: Record<string, string[]> = {
  peanuts: ["peanut"],
  groundnut: ["peanut"],
  groundnuts: ["peanut"],
  tree_nuts: ["tree_nut"],
  "tree nut": ["tree_nut"],
  "tree nuts": ["tree_nut"],
  nuts: ["peanut", "tree_nut"], // ambiguous, so exclude both
  eggs: ["egg"],
  milk: ["dairy"],
  lactose: ["dairy"],
  wheat: ["gluten"],
  soya: ["soy"],
};
const evalAllergens = z.preprocess(
  (value) =>
    Array.isArray(value)
      ? [...new Set(value.flatMap((a) => (typeof a === "string" ? (ALIASES[a.trim().toLowerCase()] ?? [a.trim().toLowerCase()]) : [a])))]
      : value,
  z.array(z.enum(ALLERGENS)).max(ALLERGENS.length),
);

/** Budget is optional because some official sample intents have none. */
export const evalProfileSchema = z.strictObject({
  diet: z.enum(DIETS),
  allergens: evalAllergens,
  city: z.enum(CITIES),
  budget: z.number().int().positive().max(1_000_000).nullish(),
});

export async function verifyToken(store: CommerceStore, token: string, now: Date): Promise<string | null> {
  return TOKEN_PATTERN.test(token) ? store.useApiToken(sha256(token), now) : null;
}

/**
 * Creates a fresh user with the given profile and returns its token (shown once).
 * No MCP tool can add an address, so the user gets a default one at the centre of the city's
 * restaurants; without it nothing could ever be previewed.
 */
export async function createEvalUser(
  admin: SupabaseClient,
  store: CommerceStore,
  input: z.infer<typeof evalProfileSchema>,
  perHour: number,
  now: Date,
): Promise<{ token: string }> {
  if (perHour === 0) throw new CommerceError("FORBIDDEN", "Evaluation tokens are switched off.");
  // A soft cap (not atomic) against someone filling the database.
  if ((await store.countApiTokensSince("eval", new Date(now.getTime() - 60 * 60_000))) >= perHour) {
    throw new CommerceError("RATE_LIMITED", "Too many evaluation users. Try again later.");
  }

  const { data, error } = await admin.auth.admin.createUser({
    email: `eval-${randomUUID()}@eval.twiggy-genie.example.com`,
    password: randomBytes(32).toString("base64url"),
    email_confirm: true,
    app_metadata: { evaluation: true },
  });
  if (error || !data.user) throw new Error(`Could not create evaluation user: ${error?.message}`);
  const userId = data.user.id;

  try {
    const restaurants = await store.listRestaurants(input.city);
    const mean = (key: "lat" | "lng") => restaurants.reduce((sum, r) => sum + r[key], 0) / restaurants.length;
    await store.saveProfile(userId, { ...input, budget: input.budget ?? null });
    await store.addAddress(userId, {
      label: "Evaluation",
      line: `Evaluation address, central ${input.city}`,
      city: input.city,
      lat: mean("lat"),
      lng: mean("lng"),
      is_default: true,
    });
    const token = `twg_${randomBytes(32).toString("base64url")}`;
    await store.insertApiToken(userId, "eval", sha256(token), now, new Date(now.getTime() + EVAL_TOKEN_TTL_MS));
    return { token };
  } catch (err) {
    await admin.auth.admin.deleteUser(userId); // leave no half-made user behind
    throw err;
  }
}
