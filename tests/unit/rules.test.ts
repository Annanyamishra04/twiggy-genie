import { describe, expect, it } from "vitest";
import { DIETS } from "@/domain/constants";
import { ROAD_FACTOR, RIDER_KMH, etaMinutes, haversineKm } from "@/domain/eta";
import { isOpenNow, isWithinHours } from "@/domain/hours";
import { dietAllows, dishViolations, subtotal, tighten } from "@/domain/rules";
import { addItemSchema, profileSchema, searchSchema } from "@/commerce/schemas";

const veg = { veg_type: "veg", jain_friendly: false } as const;
const jain = { veg_type: "veg", jain_friendly: true } as const;
const egg = { veg_type: "egg", jain_friendly: false } as const;
const meat = { veg_type: "nonveg", jain_friendly: false } as const;
/** IST wall-clock time on a fixed date. */
const ist = (hhmm: string) => new Date(`2026-12-22T${hhmm}:00+05:30`);

describe("diet", () => {
  it.each([
    ["jain", [false, true, false, false]],
    ["veg", [true, true, false, false]],
    ["eggetarian", [true, true, true, false]],
    ["nonveg", [true, true, true, true]],
  ] as const)("%s", (diet, expected) => {
    expect([veg, jain, egg, meat].map((d) => dietAllows(diet, d))).toEqual(expected);
  });
  it("orders DIETS strictest first", () => expect(DIETS).toEqual(["jain", "veg", "eggetarian", "nonveg"]));
});

describe("constraints", () => {
  it("only ever tighten", () => {
    const c = tighten(
      { diet: "veg", excludeAllergens: ["dairy"], maxTotal: 300 },
      { diet: "nonveg", excludeAllergens: ["soy"], maxTotal: 900 },
    );
    expect(c).toEqual({ diet: "veg", excludeAllergens: ["dairy", "soy"], maxTotal: 300 });
    expect(tighten(c, { diet: "jain", maxTotal: 100 })).toMatchObject({ diet: "jain", maxTotal: 100 });
  });
  it("leaves unset values unset", () => expect(tighten({}, {})).toEqual({ diet: null, excludeAllergens: [], maxTotal: null }));
  it("reports diet and allergen violations together", () => {
    const v = dishViolations({ ...egg, allergens: ["egg", "dairy"] }, { diet: "veg", excludeAllergens: ["dairy"], maxTotal: null });
    expect(v).toEqual([{ code: "DIET_CONFLICT", diet: "veg" }, { code: "ALLERGEN_CONFLICT", allergens: ["dairy"] }]);
  });
  it("totals price times quantity", () => expect(subtotal([{ price: 343, quantity: 3 }, { price: 10, quantity: 1 }])).toBe(1039));
});

describe("opening hours (IST)", () => {
  it.each([["09:59", false], ["10:00", true], ["22:59", true], ["23:00", false]])("10:00-23:00 at %s", (t, open) => {
    expect(isWithinHours("10:00-23:00", ist(t))).toBe(open);
  });
  it.each([["17:59", false], ["18:00", true], ["00:00", true], ["01:59", true], ["02:00", false]])("overnight at %s", (t, open) => {
    expect(isWithinHours("18:00-02:00", ist(t))).toBe(open);
  });
  it("is_open=false wins over the timetable", () => expect(isOpenNow({ is_open: false, open_hours: "00:00-23:59" }, ist("12:00"))).toBe(false));
  it("fails closed on unreadable hours", () => expect(isWithinHours("all day", ist("12:00"))).toBe(false));
});

describe("ETA", () => {
  const a = { lat: 12.9, lng: 77.6 };
  const b = { lat: 12.99, lng: 77.6 }; // 0.09 degrees of latitude, about 10 km
  it("measures distance", () => expect(haversineKm(a, b)).toBeCloseTo(10.0, 1));
  it("is slowest prep plus travel, rounded up", () => {
    const travel = ((haversineKm(a, b) * ROAD_FACTOR) / RIDER_KMH) * 60;
    expect(etaMinutes([10, 25, 15], a, b)).toBe(Math.ceil(25 + travel));
    expect(etaMinutes([12], a, a)).toBe(12);
  });
});

describe("input contracts", () => {
  const profile = { diet: "eggetarian", allergens: ["peanut"], city: "Pune", budget: 400 };
  it("accepts diet, allergens, city and budget", () => expect(profileSchema.parse(profile)).toEqual(profile));
  it.each([
    { diet: "vegan" }, { allergens: ["kiwi"] }, { city: "Kanpur" }, { budget: 0 }, { budget: 10.5 }, { extra: 1 },
  ])("rejects %o", (bad) => expect(profileSchema.safeParse({ ...profile, ...bad }).success).toBe(false));
  it("requires every profile field, so allergens cannot be wiped by omission", () => {
    expect(profileSchema.safeParse({ diet: "veg" }).success).toBe(false);
  });
  it("rejects a misspelt safety filter", () => expect(searchSchema.safeParse({ exclude_allergen: "dairy" }).success).toBe(false));
  it("rejects bad quantities", () => {
    for (const quantity of [0, -1, 1.5, 21]) expect(addItemSchema.safeParse({ dish_id: "D0001", quantity }).success).toBe(false);
  });
});
