/** Remote MCP endpoint: stateless Streamable HTTP, one Bearer token per user. */
import { createMcpHandler } from "@modelcontextprotocol/server";
import { CommerceStore } from "@/commerce/store";
import { verifyToken } from "@/commerce/tokens";
import { getServerEnv } from "@/config/env";
import { createAdminClient } from "@/lib/supabase/admin";
import { buildMcpServer } from "@/mcp/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function refuse(status: number, message: string, headers: Record<string, string> = {}) {
  return Response.json(
    { jsonrpc: "2.0", error: { code: -32001, message }, id: null },
    { status, headers: { "cache-control": "no-store", ...headers } },
  );
}

async function handle(request: Request): Promise<Response> {
  // DNS-rebinding protection required by the MCP spec. Non-browser clients send no Origin.
  const origin = request.headers.get("origin");
  const host = request.headers.get("x-forwarded-host") ?? request.headers.get("host") ?? new URL(request.url).host;
  if (origin && URL.parse(origin)?.host !== host) return refuse(403, "Cross-origin request refused.");

  try {
    const token = /^Bearer (\S+)$/i.exec(request.headers.get("authorization") ?? "")?.[1];
    const store = new CommerceStore(createAdminClient());
    const userId = token ? await verifyToken(store, token, new Date()) : null;
    if (!userId) {
      return refuse(401, "Send a valid, unexpired Bearer token.", { "www-authenticate": 'Bearer realm="twiggy-genie"' });
    }
    // A handler per request: nothing is shared between users.
    const { requireClientApproval } = getServerEnv();
    return await createMcpHandler(({ era }) => buildMcpServer(store, userId, { era, requireClientApproval })).fetch(request);
  } catch (err) {
    console.error(err);
    return refuse(500, "Something went wrong.");
  }
}

export const GET = handle;
export const POST = handle;
export const DELETE = handle;
