"use server";

import { redirect } from "next/navigation";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";

const credentials = z.object({
  email: z.string().trim().toLowerCase().pipe(z.email()),
  password: z.string().min(8, "Password must be at least 8 characters").max(72),
});

function back(message: string, kind: "error" | "info" = "error"): never {
  redirect(`/login?${kind}=${encodeURIComponent(message)}`);
}

function parse(formData: FormData) {
  const parsed = credentials.safeParse({ email: formData.get("email"), password: formData.get("password") });
  if (!parsed.success) back(parsed.error.issues[0]?.message ?? "Check your email and password");
  return parsed.data;
}

export async function signIn(formData: FormData) {
  const { email, password } = parse(formData);
  const supabase = await createClient();
  const { error } = await supabase.auth.signInWithPassword({ email, password });
  if (error) back("Wrong email or password");
  redirect("/account");
}

export async function signUp(formData: FormData) {
  const { email, password } = parse(formData);
  const supabase = await createClient();
  const { data, error } = await supabase.auth.signUp({ email, password });
  if (error) back(error.message);
  // With email confirmation enabled there is no session yet.
  if (!data.session) back("Account created. Check your email to confirm, then sign in.", "info");
  redirect("/account");
}

export async function signOut() {
  const supabase = await createClient();
  await supabase.auth.signOut();
  redirect("/login");
}
