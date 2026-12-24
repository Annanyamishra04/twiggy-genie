import Link from "next/link";
import { isSupabaseConfigured } from "@/config/env";

// Reads runtime configuration, so it must not be frozen at build time.
export const dynamic = "force-dynamic";

export default function Home() {
  const configured = isSupabaseConfigured();
  return (
    <div className="stack">
      <h1>Twiggy Genie</h1>
      <p>Order food by talking to Genie. Diet, allergens and budget are enforced on the server, not left to the AI.</p>

      {!configured && (
        <p className="card notice">
          Supabase is not configured yet. Copy <code>.env.example</code> to <code>.env</code> and fill it in, then restart.
        </p>
      )}

      <div className="row">
        <Link className="button" href="/chat">Order with Genie</Link>
        <Link className="button secondary" href="/login">Sign in</Link>
        <Link className="button secondary" href="/account">Your account</Link>
      </div>
    </div>
  );
}
