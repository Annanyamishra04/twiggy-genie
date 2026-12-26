import Link from "next/link";
import { isSupabaseConfigured } from "@/config/env";

// Reads runtime configuration, so it must not be frozen at build time.
export const dynamic = "force-dynamic";

export default function Home() {
  const configured = isSupabaseConfigured();
  return (
    <div className="stack">
      <section className="hero">
        <h1>Say what you’re craving.<br /><em>Genie handles the rest.</em></h1>
        <p>Tell Genie what you want in your own words. Your diet, allergies and budget are checked by the server, and nothing is ordered until you press Confirm.</p>
        <div className="row">
          <Link className="button" href="/chat">Order with Genie</Link>
          <Link className="button secondary" href="/restaurants">Browse restaurants</Link>
          <Link className="button secondary" href="/login">Sign in</Link>
        </div>
      </section>
      {!configured && (
        <p className="notice">
          Supabase is not configured yet. Copy <code>.env.example</code> to <code>.env</code> and fill it in, then restart.
        </p>
      )}
      <div className="grid">
        {[["💬", "Talk naturally", "“Dinner under ₹500, no peanuts” is enough."], ["🛡️", "Safe by design", "Allergen, diet and budget rules live in code, not in the AI."], ["✅", "You stay in control", "Review the total first. Large orders are confirmed twice."]].map(([icon, title, text]) => (
          <div key={title} className="card stack lift"><div className="tile">{icon}</div><h3>{title}</h3><p className="muted">{text}</p></div>
        ))}
      </div>
    </div>
  );
}
