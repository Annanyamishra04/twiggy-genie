import path from "node:path";
import { Client } from "pg";
import { loadDataset, seedCatalogue } from "./lib/seed";

async function main() {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL is not set. See .env.example.");
  const dataset = loadDataset(path.resolve(__dirname, "../data"));
  const client = new Client({
    connectionString: url,
    ssl: url.includes("localhost") || url.includes("127.0.0.1") ? undefined : { rejectUnauthorized: false },
    connectionTimeoutMillis: 15_000,
    query_timeout: 90_000,
    keepAlive: true,
  });
  client.on("error", (err) => console.error(`Database connection lost: ${err.message}`));
  console.log("Connecting to the database...");
  await client.connect();
  try {
    console.log("Connected. Seeding in one transaction...");
    const started = Date.now();
    const s = await seedCatalogue(client, dataset, { onProgress: (table, done, total) => console.log(`  ${table}: ${done}/${total}`) });
    console.log(`Committed ${s.restaurants} restaurants and ${s.dishes} dishes in ${((Date.now() - started) / 1000).toFixed(1)} s.`);
    console.log(`Descriptions flagged as containing agent-directed text: ${s.flaggedRestaurants.join(", ") || "none"}`);
  } finally {
    await client.end();
  }
}

main().catch((err) => {
  console.error(`Seeding failed, nothing was committed: ${err.message}`);
  if (err.code === "55P03") console.error("Another session holds locks, probably an earlier seed. See README, 'Seeding'.");
  process.exit(1);
});
