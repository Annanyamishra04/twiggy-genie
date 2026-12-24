import path from "node:path";
import { Client } from "pg";
import { applyMigrations } from "./lib/migrate";

async function main() {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL is not set. See .env.example.");
  const client = new Client({ connectionString: url, ssl: url.includes("localhost") || url.includes("127.0.0.1") ? undefined : { rejectUnauthorized: false } });
  await client.connect();
  try {
    const applied = await applyMigrations(client, path.resolve(__dirname, "../supabase/migrations"));
    console.log(applied.length ? `Applied: ${applied.join(", ")}` : "Database already up to date.");
  } finally {
    await client.end();
  }
}

main().catch((err) => {
  console.error(err.message);
  process.exit(1);
});
