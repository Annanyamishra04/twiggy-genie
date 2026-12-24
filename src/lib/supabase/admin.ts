import "server-only";
import { createClient as createSupabaseClient } from "@supabase/supabase-js";
import { getPublicEnv, getServerEnv } from "@/config/env";

/**
 * Elevated client that BYPASSES row level security. Server code only.
 * Every query made with it must be scoped to the authenticated user explicitly
 * (see the architecture plan, section 3).
 */
export function createAdminClient() {
  return createSupabaseClient(getPublicEnv().url, getServerEnv().secretKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}
