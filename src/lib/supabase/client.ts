import { createBrowserClient } from "@supabase/ssr";
import { getPublicEnv } from "@/config/env";

/** Browser client. Uses only the publishable key; row level security protects the data. */
export function createClient() {
  const env = getPublicEnv();
  return createBrowserClient(env.url, env.publishableKey);
}
