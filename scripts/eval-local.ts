/**
 * Runs the evaluation against a throwaway local stack (real PostgreSQL, PostgREST and next start;
 * stand-in auth). Needs TEST_DATABASE_URL and POSTGREST_BIN. Arguments go to scripts/eval.ts.
 */
import { spawn } from "node:child_process";
import { startStack } from "../tests/support/stack";

async function main() {
  for (const name of ["TEST_DATABASE_URL", "POSTGREST_BIN"]) {
    if (!process.env[name]) throw new Error(`Set ${name} (see README, "Live evaluation").`);
  }
  // Check the key and model before spending minutes on a build.
  const check = spawn("npx", ["tsx", "--conditions=react-server", "scripts/eval.ts", ...process.argv.slice(2), "--check"], { stdio: "inherit" });
  if ((await new Promise((done) => check.on("exit", done))) !== 0) process.exit(1);
  if (process.argv.includes("--check")) return;
  const stack = await startStack(process.env.TEST_DATABASE_URL!, process.env.POSTGREST_BIN!);
  const env = { ...process.env, NEXT_PUBLIC_SUPABASE_URL: stack.url, NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "local-evaluation-placeholder-key", SUPABASE_SECRET_KEY: stack.serviceKey };
  const run = (args: string[], stdio: "ignore" | "inherit" | ["ignore", "ignore", "inherit"]) => spawn("npx", args, { env, stdio, detached: true });
  const exit = (p: ReturnType<typeof run>) => new Promise<number>((done) => p.on("exit", (c) => done(c ?? 1)));
  let server: ReturnType<typeof run> | undefined;
  let code = 1;
  try {
    // The Supabase URL is baked into the build.
    if ((await exit(run(["next", "build"], ["ignore", "ignore", "inherit"]))) !== 0) throw new Error("next build failed");
    server = run(["next", "start", "-p", "3123"], "ignore");
    for (let i = 0; i < 60 && !(await fetch("http://localhost:3123/api/health").catch(() => null)); i++) await new Promise((r) => setTimeout(r, 500));
    code = await exit(run(["tsx", "--conditions=react-server", "scripts/eval.ts", "--base", "http://localhost:3123", ...process.argv.slice(2)], "inherit"));
  } finally {
    if (server?.pid) process.kill(-server.pid);
    await stack.stop();
  }
  process.exit(code);
}
main().catch((err) => { console.error(err.message); process.exit(1); });
