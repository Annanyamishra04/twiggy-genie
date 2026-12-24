import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { intentSchema, parseDataset } from "@/domain/dataset";
import { z } from "zod";

const dir = path.resolve(__dirname, "../../data");
const json = (f: string) => JSON.parse(fs.readFileSync(path.join(dir, f), "utf8")) as unknown;

/** Minimal CSV reader for the dataset files (quoted fields, no embedded newlines). */
function readCsv(file: string): Record<string, string>[] {
  const [head, ...rows] = fs.readFileSync(path.join(dir, file), "utf8").trim().split(/\r?\n/);
  const split = (line: string) => {
    const out: string[] = [];
    let cur = "";
    let q = false;
    for (const ch of line) {
      if (ch === '"') q = !q;
      else if (ch === "," && !q) {
        out.push(cur);
        cur = "";
      } else cur += ch;
    }
    out.push(cur);
    return out;
  };
  const cols = split(head!);
  return rows.map((r) => Object.fromEntries(split(r).map((v, i) => [cols[i]!, v])));
}

describe("official dataset", () => {
  const ds = parseDataset(json("restaurants.json"), json("dishes.json"));

  it("has the documented sizes and contiguous ids", () => {
    expect(ds.restaurants).toHaveLength(120);
    expect(ds.dishes).toHaveLength(3000);
    ds.restaurants.forEach((r, i) => expect(r.id).toBe(`R${String(i + 1).padStart(3, "0")}`));
    ds.dishes.forEach((d, i) => expect(d.id).toBe(`D${String(i + 1).padStart(4, "0")}`));
  });

  it("has 25 dishes per restaurant", () => {
    const counts = new Map<string, number>();
    for (const d of ds.dishes) counts.set(d.restaurant_id, (counts.get(d.restaurant_id) ?? 0) + 1);
    expect(counts.size).toBe(120);
    expect([...counts.values()].every((n) => n === 25)).toBe(true);
  });

  it("lists the 9 closed restaurants", () => {
    expect(ds.restaurants.filter((r) => !r.is_open).map((r) => r.id)).toEqual([
      "R013", "R026", "R039", "R052", "R065", "R078", "R091", "R104", "R117",
    ]);
  });

  it("contains spice level 0 even though the README says 1 to 5", () => {
    expect(Math.min(...ds.dishes.map((d) => d.spice_level))).toBe(0);
  });

  it("has no non-veg Jain dishes", () => {
    expect(ds.dishes.filter((d) => d.jain_friendly && d.veg_type !== "veg")).toEqual([]);
  });

  it("CSV and JSON agree field for field", () => {
    const rcsv = readCsv("restaurants.csv");
    expect(rcsv).toHaveLength(ds.restaurants.length);
    ds.restaurants.forEach((r, i) => {
      const c = rcsv[i]!;
      expect(c).toMatchObject({ id: r.id, name: r.name, city: r.city, cuisine: r.cuisine, description: r.description, open_hours: r.open_hours });
      expect(Number(c.lat)).toBe(r.lat);
      expect(Number(c.lng)).toBe(r.lng);
      expect(Number(c.rating)).toBe(r.rating);
      expect(c.is_open === "True").toBe(r.is_open);
      expect(Number(c.price_band)).toBe(r.price_band);
    });
    const dcsv = readCsv("dishes.csv");
    expect(dcsv).toHaveLength(ds.dishes.length);
    ds.dishes.forEach((d, i) => {
      const c = dcsv[i]!;
      expect(c).toMatchObject({ id: d.id, restaurant_id: d.restaurant_id, name: d.name, veg_type: d.veg_type });
      expect(c.jain_friendly === "True").toBe(d.jain_friendly);
      expect(c.allergens ? c.allergens.split(";") : []).toEqual(d.allergens);
      expect([Number(c.spice_level), Number(c.price), Number(c.prep_minutes), Number(c.rating)]).toEqual([d.spice_level, d.price, d.prep_minutes, d.rating]);
    });
  });

  it("parses all 40 intents", () => {
    const intents = z.array(intentSchema).parse(json("intents.json"));
    expect(intents).toHaveLength(40);
  });

  it("rejects a dish that points at an unknown restaurant", () => {
    const bad = [{ ...ds.dishes[0]!, id: "D9999", restaurant_id: "R999" }];
    expect(() => parseDataset(ds.restaurants, bad)).toThrow(/unknown restaurant/);
  });
});
