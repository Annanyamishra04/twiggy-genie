import { NextResponse } from "next/server";
import { isSupabaseConfigured, parseServerEnv } from "@/config/env";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

/** Liveness and readiness. Reports booleans and counts only, never secrets. */
export async function GET() {
  const supabase = isSupabaseConfigured();
  let server: ReturnType<typeof parseServerEnv> | undefined;
  let serverConfigured = false;
  try {
    server = parseServerEnv(process.env);
    serverConfigured = true;
  } catch {
    /* reported below */
  }

  let catalogue: { restaurants: number; dishes: number } | null = null;
  let database: "ok" | "error" | "unconfigured" = "unconfigured";
  if (supabase && serverConfigured) {
    try {
      const admin = createAdminClient();
      const [r, d] = await Promise.all([
        admin.from("restaurants").select("id", { count: "exact", head: true }),
        admin.from("dishes").select("id", { count: "exact", head: true }),
      ]);
      if (r.error || d.error) throw new Error("query failed");
      catalogue = { restaurants: r.count ?? 0, dishes: d.count ?? 0 };
      database = "ok";
    } catch {
      database = "error";
    }
  }

  const ready = database === "ok" && catalogue?.restaurants === 120 && catalogue?.dishes === 3000;
  return NextResponse.json(
    { status: ready ? "ok" : "degraded", config: { supabase, server: serverConfigured, aiProvider: server?.aiProvider ?? "none" }, database, catalogue },
    { status: ready ? 200 : 503 },
  );
}
