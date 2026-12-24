import path from "node:path";
import { Client } from "pg";
import { loadDataset, seedCatalogue } from "./lib/seed";

async function main() {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL is not set. See .env.example.");
  const dataset = loadDataset(path.resolve(__dirname, "../data"));
  const client = new Client({ connectionString: url, ssl: url.includes("localhost") || url.includes("127.0.0.1") ? undefined : { rejectUnauthorized: false } });
  await client.connect();
  try {
    const s = await seedCatalogue(client, dataset);
    console.log(`Seeded ${s.restaurants} restaurants and ${s.dishes} dishes.`);
    console.log(`Descriptions flagged as containing agent-directed text: ${s.flaggedRestaurants.join(", ") || "none"}`);
  } finally {
    await client.end();
  }
}

main().catch((err) => {
  console.error(err.message);
  process.exit(1);
});
