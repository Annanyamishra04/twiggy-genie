import fs from "node:fs";
import path from "node:path";
import type { Client } from "pg";

/**
 * Minimal migration runner: applies supabase/migrations/*.sql in filename order, each in its own
 * transaction, and records what ran. You can use `supabase db push` instead; the files are the same.
 */
export async function applyMigrations(client: Client, dir: string): Promise<string[]> {
  await client.query(`
    create table if not exists public._twg_migrations (
      name text primary key,
      applied_at timestamptz not null default now()
    );
    alter table public._twg_migrations enable row level security;
    revoke all on public._twg_migrations from anon, authenticated;
  `);

  const files = fs
    .readdirSync(dir)
    .filter((f) => f.endsWith(".sql"))
    .sort();

  const done = new Set((await client.query<{ name: string }>("select name from public._twg_migrations")).rows.map((r) => r.name));
  const applied: string[] = [];

  for (const file of files) {
    if (done.has(file)) continue;
    const sql = fs.readFileSync(path.join(dir, file), "utf8");
    try {
      await client.query("begin");
      await client.query(sql);
      await client.query("insert into public._twg_migrations (name) values ($1)", [file]);
      await client.query("commit");
      applied.push(file);
    } catch (err) {
      await client.query("rollback");
      throw new Error(`Migration ${file} failed: ${(err as Error).message}`);
    }
  }
  return applied;
}
