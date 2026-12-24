/**
 * Test-only stack: throwaway PostgreSQL database + real PostgREST + a tiny gateway that serves
 * /rest/v1 (forwarded) and /auth/v1/user (FAKE: tokens are looked up in a table below).
 * This exercises the real supabase-js queries, but it is NOT Supabase.
 */
import { spawn, type ChildProcess } from "node:child_process";
import { createHmac, randomBytes } from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import type { AddressInfo } from "node:net";
import { Client } from "pg";
import { applyMigrations } from "../../scripts/lib/migrate";
import { loadDataset, seedCatalogue } from "../../scripts/lib/seed";

const root = path.resolve(__dirname, "../..");

export async function startStack(adminUrl: string, postgrestBin: string) {
  const dbName = `twg_api_${randomBytes(4).toString("hex")}`;
  const admin = new Client({ connectionString: adminUrl });
  await admin.connect();
  await admin.query(`create database ${dbName}`);
  const dbUrl = new URL(adminUrl);
  dbUrl.pathname = `/${dbName}`;
  const db = new Client({ connectionString: dbUrl.toString() });
  await db.connect();
  await db.query(fs.readFileSync(path.join(root, "tests/support/supabase-shim.sql"), "utf8"));
  await applyMigrations(db, path.join(root, "supabase/migrations"));
  await seedCatalogue(db, loadDataset(path.join(root, "data")));

  const secret = randomBytes(32).toString("hex");
  const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString("base64url");
  const unsigned = `${b64({ alg: "HS256", typ: "JWT" })}.${b64({ role: "service_role" })}`;
  const serviceKey = `${unsigned}.${createHmac("sha256", secret).update(unsigned).digest("base64url")}`;

  const port = 20000 + Math.floor(Math.random() * 20000);
  const rest: ChildProcess = spawn(postgrestBin, [], {
    env: {
      ...process.env,
      PGRST_DB_URI: dbUrl.toString(),
      PGRST_DB_SCHEMAS: "public",
      PGRST_DB_ANON_ROLE: "anon",
      PGRST_JWT_SECRET: secret,
      PGRST_SERVER_PORT: String(port),
      PGRST_DB_MAX_ROWS: "1000", // Supabase's default cap
    },
    stdio: "ignore",
  });

  const tokens = new Map<string, string>(); // token -> user id
  const gateway = http.createServer(async (req, res) => {
    if (req.url?.startsWith("/auth/v1/user")) {
      const id = tokens.get((req.headers.authorization ?? "").replace("Bearer ", ""));
      res.writeHead(id ? 200 : 401, { "content-type": "application/json" });
      return void res.end(JSON.stringify(id ? { id, aud: "authenticated" } : { message: "invalid token" }));
    }
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk as Buffer);
    if (req.url?.startsWith("/auth/v1/admin/users")) {
      // FAKE admin API: only what evaluation users need, and only with the service key.
      if (req.headers.authorization !== `Bearer ${serviceKey}`) return void res.writeHead(401).end();
      let user: object = {};
      if (req.method === "POST") {
        const { email } = JSON.parse(Buffer.concat(chunks).toString()) as { email: string };
        const { rows } = await db.query("insert into auth.users (email) values ($1) returning id, email", [email]);
        user = rows[0] as object;
      } else {
        await db.query("delete from auth.users where id = $1", [req.url.split("/").pop()]);
      }
      res.writeHead(200, { "content-type": "application/json" });
      return void res.end(JSON.stringify(user));
    }
    const headers = Object.fromEntries(
      Object.entries(req.headers).filter(([k]) => !["host", "connection", "content-length"].includes(k)),
    ) as Record<string, string>;
    const upstream = await fetch(`http://127.0.0.1:${port}${req.url!.replace("/rest/v1", "")}`, {
      method: req.method,
      headers,
      body: chunks.length ? Buffer.concat(chunks) : undefined,
    });
    const out = Object.fromEntries([...upstream.headers].filter(([k]) => !["content-encoding", "transfer-encoding", "content-length", "connection"].includes(k)));
    res.writeHead(upstream.status, out);
    res.end(Buffer.from(await upstream.arrayBuffer()));
  });
  await new Promise<void>((r) => gateway.listen(0, "127.0.0.1", r));
  const url = `http://127.0.0.1:${(gateway.address() as AddressInfo).port}`;

  for (let i = 0; ; i++) {
    if ((await fetch(`http://127.0.0.1:${port}/`).catch(() => null))?.ok) break;
    if (i > 100) throw new Error("PostgREST did not start");
    await new Promise((r) => setTimeout(r, 100));
  }

  return {
    db,
    url,
    serviceKey,
    /** Create an auth user (the trigger makes an empty profile) with a fake access token. */
    async user() {
      const { rows } = await db.query("insert into auth.users default values returning id");
      const id = rows[0].id as string;
      const token = randomBytes(16).toString("hex");
      tokens.set(token, id);
      return { id, token };
    },
    async stop() {
      gateway.closeAllConnections();
      gateway.close();
      rest.kill();
      await db.end();
      await admin.query(`drop database if exists ${dbName} with (force)`);
      await admin.end();
    },
  };
}
