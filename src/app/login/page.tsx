import { isSupabaseConfigured } from "@/config/env";
import { signIn, signUp } from "./actions";

export const metadata = { title: "Sign in · Twiggy Genie" };

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ error?: string; info?: string }> }) {
  const { error, info } = await searchParams;
  const configured = isSupabaseConfigured();

  return (
    <div className="stack narrow">
      <h1>Welcome back</h1>
      <p className="muted">Sign in, or create an account to start ordering.</p>
      {error && <p role="alert" className="error">{error}</p>}
      {info && <p role="status" className="notice">{info}</p>}
      {!configured && <p className="card notice">Supabase is not configured, so sign-in is unavailable. See the README.</p>}

      <form className="card stack">
        <label>
          Email
          <input name="email" type="email" autoComplete="email" required />
        </label>
        <label>
          Password
          <input name="password" type="password" autoComplete="current-password" minLength={8} maxLength={72} required />
        </label>
        <div className="row">
          <button formAction={signIn} disabled={!configured}>Sign in</button>
          <button formAction={signUp} className="secondary" disabled={!configured}>Create account</button>
        </div>
      </form>
    </div>
  );
}
