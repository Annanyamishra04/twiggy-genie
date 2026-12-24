/**
 * Safety and pricing rules. Pure functions, no I/O: every surface (REST now, MCP and chat later)
 * must go through these.
 */
import { DIETS, type Allergen, type Diet, type VegType } from "./constants";

export interface Constraints {
  diet: Diet | null;
  excludeAllergens: Allergen[];
  /** Maximum order total in rupees. */
  maxTotal: number | null;
}

export interface RuleDish {
  veg_type: VegType;
  jain_friendly: boolean;
  allergens: readonly Allergen[];
}

export type DishViolation = { code: "DIET_CONFLICT"; diet: Diet } | { code: "ALLERGEN_CONFLICT"; allergens: Allergen[] };

export function dietAllows(diet: Diet, dish: Pick<RuleDish, "veg_type" | "jain_friendly">): boolean {
  switch (diet) {
    case "jain":
      return dish.veg_type === "veg" && dish.jain_friendly;
    case "veg":
      return dish.veg_type === "veg";
    case "eggetarian":
      return dish.veg_type === "veg" || dish.veg_type === "egg";
    case "nonveg":
      return true;
  }
}

/** Combine constraint sets. The result is never looser than any input. */
export function tighten(...sets: Partial<Constraints>[]): Constraints {
  let diet: Diet | null = null;
  let maxTotal: number | null = null;
  const allergens = new Set<Allergen>();
  for (const s of sets) {
    if (s.diet && (diet === null || DIETS.indexOf(s.diet) < DIETS.indexOf(diet))) diet = s.diet;
    if (s.maxTotal != null) maxTotal = maxTotal === null ? s.maxTotal : Math.min(maxTotal, s.maxTotal);
    s.excludeAllergens?.forEach((a) => allergens.add(a));
  }
  return { diet, maxTotal, excludeAllergens: [...allergens].sort() };
}

export function dishViolations(dish: RuleDish, c: Constraints): DishViolation[] {
  const out: DishViolation[] = [];
  if (c.diet && !dietAllows(c.diet, dish)) out.push({ code: "DIET_CONFLICT", diet: c.diet });
  const hit = dish.allergens.filter((a) => c.excludeAllergens.includes(a));
  if (hit.length) out.push({ code: "ALLERGEN_CONFLICT", allergens: hit });
  return out;
}

export function subtotal(lines: readonly { price: number; quantity: number }[]): number {
  return lines.reduce((sum, l) => sum + l.price * l.quantity, 0);
}

/** Orders strictly above this need two human approvals (see order_previews.approvals). */
export const SECOND_APPROVAL_ABOVE = 2000;
