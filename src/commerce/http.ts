/** Shared plumbing for the API routes: authentication, input parsing and error shape. */
import "server-only";
import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { CommerceError, asCommerceError } from "./errors";
import { CommerceStore } from "./store";

export interface Context {
  store: CommerceStore;
  userId: string;
  now: Date;
}

/**
 * A Supabase access token (Authorization: Bearer) or the web app's session cookie.
 * Both are verified with Supabase Auth. Personal api_tokens work on /mcp only.
 */
export async function authenticate(request: Request): Promise<string> {
  const header = request.headers.get("authorization");
  if (header) {
    const token = /^Bearer (\S+)$/.exec(header)?.[1];
    const user = token ? (await createAdminClient().auth.getUser(token)).data.user : null;
    if (user) return user.id;
  } else {
    // Cookies are sent automatically by browsers, so writes must come from our own origin.
    const origin = request.headers.get("origin");
    const host = request.headers.get("x-forwarded-host") ?? request.headers.get("host");
    if (request.method !== "GET" && (!origin || URL.parse(origin)?.host !== host)) {
      throw new CommerceError("FORBIDDEN", "Cross-origin request refused.");
    }
    const user = (await (await createClient()).auth.getUser()).data.user;
    if (user) return user.id;
  }
  throw new CommerceError("UNAUTHENTICATED", "Sign in, or send a valid bearer token.");
}

export async function handle(request: Request, run: (ctx: Context) => Promise<unknown>): Promise<NextResponse> {
  const headers = { "cache-control": "no-store" };
  try {
    const userId = await authenticate(request);
    const body = await run({ store: new CommerceStore(createAdminClient()), userId, now: new Date() });
    return NextResponse.json(body, { headers });
  } catch (err) {
    return errorResponse(err);
  }
}

export function errorResponse(err: unknown): NextResponse {
  const headers = { "cache-control": "no-store" };
  const known = asCommerceError(err);
  if (known) {
    return NextResponse.json(
      { error: { code: known.code, message: known.message, details: known.details } },
      { status: known.status, headers },
    );
  }
  console.error(err);
  return NextResponse.json({ error: { code: "INTERNAL", message: "Something went wrong." } }, { status: 500, headers });
}

export async function jsonBody(request: Request): Promise<unknown> {
  try {
    return await request.json();
  } catch {
    throw new CommerceError("INVALID_INPUT", "The body must be JSON.");
  }
}

export const query = (request: Request) => Object.fromEntries(new URL(request.url).searchParams);
