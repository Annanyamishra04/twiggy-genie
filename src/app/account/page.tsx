import { redirect } from "next/navigation";
import { isSupabaseConfigured } from "@/config/env";
import { createClient } from "@/lib/supabase/server";
import { ProfileForm } from "./profile-form";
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
    <div className="stack narrow">
      <h1>Your account</h1>
      <p className="muted">Signed in as {auth.user.email}</p>

      <ProfileForm profile={profile} />

      <form action={signOut}>
        <button className="secondary">Sign out</button>
      </form>
    </div>
  );
}
