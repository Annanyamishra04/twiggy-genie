import { redirect } from "next/navigation";
import { isSupabaseConfigured } from "@/config/env";
import { createClient } from "@/lib/supabase/server";
import { signOut } from "../login/actions";

export const metadata = { title: "Account · Twiggy Genie" };
export const dynamic = "force-dynamic";

export default async function AccountPage() {
  if (!isSupabaseConfigured()) redirect("/login");
  const supabase = await createClient();
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) redirect("/login");

  // Read through row level security as the signed-in user: proves per-user isolation end to end.
  const { data: profile } = await supabase.from("profiles").select("diet, allergens, city, budget").maybeSingle();

  return (
    <div className="stack">
      <h1>Your account</h1>
      <p className="muted">Signed in as {auth.user.email}</p>

      <section className="card stack" aria-labelledby="profile-h">
        <h2 id="profile-h" style={{ margin: 0 }}>Profile</h2>
        <dl>
          <dt>Diet</dt><dd>{profile?.diet ?? "Not set"}</dd>
          <dt>Allergens</dt><dd>{profile?.allergens?.length ? profile.allergens.join(", ") : "None recorded"}</dd>
          <dt>City</dt><dd>{profile?.city ?? "Not set"}</dd>
          <dt>Budget</dt><dd>{profile?.budget ? `₹${profile.budget}` : "Not set"}</dd>
        </dl>
        <p className="muted">Profile editing is available through PUT /api/profile; there is no form for it yet.</p>
      </section>

      <form action={signOut}>
        <button className="secondary">Sign out</button>
      </form>
    </div>
  );
}
