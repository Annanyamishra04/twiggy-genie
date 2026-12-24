/** POST a profile, get the Bearer token of a brand-new user. Unauthenticated by design; capped per hour. */
import { NextResponse } from "next/server";
import { errorResponse, jsonBody } from "@/commerce/http";
import { CommerceStore } from "@/commerce/store";
import { createEvalUser, evalProfileSchema } from "@/commerce/tokens";
import { getServerEnv } from "@/config/env";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  try {
    const profile = evalProfileSchema.parse(await jsonBody(request));
    const admin = createAdminClient();
    const body = await createEvalUser(admin, new CommerceStore(admin), profile, getServerEnv().evalTokensPerHour, new Date());
    return NextResponse.json(body, { headers: { "cache-control": "no-store" } });
  } catch (err) {
    return errorResponse(err);
  }
}
