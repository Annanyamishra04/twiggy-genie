/** The /mcp and /api/eval/token handlers on a real HTTP port, over the test stack. */
import { createHash } from "node:crypto";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { vi } from "vitest";
import { startStack } from "./stack";

export async function startApp() {
  const stack = await startStack(process.env.TEST_DATABASE_URL!, process.env.POSTGREST_BIN!);
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", stack.url);
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "test-publishable-key-not-real");
  vi.stubEnv("SUPABASE_SECRET_KEY", stack.serviceKey);
  const mcp = await import("@/app/mcp/route");
  const evalToken = await import("@/app/api/eval/token/route");

  let base = "";
  const server = http.createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    const request = new Request(`${base}${req.url}`, {
      method: req.method,
      headers: req.headers as Record<string, string>,
      body: chunks.length ? Buffer.concat(chunks) : undefined,
    });
    const handler = req.url === "/mcp" ? mcp[req.method as "POST"] : evalToken.POST;
    const response = await handler(request);
    res.writeHead(response.status, Object.fromEntries(response.headers));
    res.end(Buffer.from(await response.arrayBuffer()));
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  return {
    base,
    stack,
    db: stack.db,
    /** A fresh evaluation user's token. */
    async token(profile: object = {}) {
      const res = await fetch(`${base}/api/eval/token`, {
        method: "POST",
        body: JSON.stringify({ diet: "nonveg", allergens: [], city: "Bengaluru", budget: 5000, ...profile }),
      });
      return ((await res.json()) as { token: string }).token;
    },
    async userOf(token: string) {
      const hash = createHash("sha256").update(token).digest("hex");
      return (await stack.db.query("select user_id from api_tokens where token_hash = $1", [hash])).rows[0].user_id as string;
    },
    async stop() {
      server.closeAllConnections();
      server.close();
      await stack.stop();
    },
  };
}
export type TestApp = Awaited<ReturnType<typeof startApp>>;
