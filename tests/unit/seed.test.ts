import path from "node:path";
import type { Client } from "pg";
import { describe, expect, it } from "vitest";
import { loadDataset, seedCatalogue } from "../../scripts/lib/seed";

const dataset = loadDataset(path.resolve(__dirname, "../../data"));

function fake(failAt?: number) {
  const log: { sql: string; rows?: { id: string }[] }[] = [];
  let inserts = 0;
  const client = {
    async query(sql: string, params?: unknown[]) {
      const insert = sql.startsWith("insert");
      log.push({ sql, rows: insert ? JSON.parse(params![0] as string) : undefined });
      if (insert && ++inserts === failAt) throw new Error("boom");
      return { rows: [{ n: (params?.[0] as string[] | undefined)?.length }] };
    },
  };
  return { client: client as unknown as Client, log };
}

describe("seed batching", () => {
  it("sends every ID once, in order, in a few batches, and reports progress", async () => {
    const { client, log } = fake();
    const progress: string[] = [];
    await seedCatalogue(client, dataset, { onProgress: (t, done) => progress.push(`${t} ${done}`) });
    const inserts = log.filter((q) => q.rows);
    expect(inserts.map((q) => q.rows!.length)).toEqual([40, 40, 40, 500, 500, 500, 500, 500, 500]);
    expect(inserts.flatMap((q) => q.rows!.map((r) => r.id))).toEqual([...dataset.restaurants, ...dataset.dishes].map((r) => r.id));
    expect(log).toHaveLength(14);
    expect(log.at(-1)!.sql).toBe("commit");
    expect(progress.at(-1)).toBe("dishes 3000");
  });
  it("rolls back and keeps the original error when a batch fails", async () => {
    const { client, log } = fake(5);
    await expect(seedCatalogue(client, dataset)).rejects.toThrow("boom");
    expect(log.at(-1)!.sql).toBe("rollback");
    expect(log.map((q) => q.sql)).not.toContain("commit");
  });
});
