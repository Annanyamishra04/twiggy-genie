/** Restrictions the user typed, read by code so they hold even if the model ignores them. Only ever tightens. */
import type { Constraints } from "@/domain/rules";

const WORDS: Record<string, RegExp> = {
  peanut: /pea ?nuts?|ground ?nuts?|m(oo|u)ng ?(ph|f)ali|\bnuts?\b/,
  tree_nut: /tree ?nuts?|cashews?|kaju|almonds?|badam|walnuts?|\bnuts?\b/,
  dairy: /dairy|milk|doodh|lactose/,
  egg: /\beggs?\b|\banda\b/,
  gluten: /gluten|wheat/,
  soy: /\bsoy/,
  shellfish: /shellfish|sea ?food|prawns?|shrimp/,
};
const AVOID = /\bno\b|without|allerg|intoleran|avoid|\bnahi|\bmat\b|\bbina\b|free\b|can'?t (eat|have)/;

export function declared(texts: string[]): Constraints {
  const found = new Set<string>();
  let diet: Constraints["diet"] = null;
  for (const clause of texts.join(". ").toLowerCase().split(/[.;!?\n]|\bbut\b|\blekin\b/)) {
    if (AVOID.test(clause)) for (const [name, re] of Object.entries(WORDS)) if (re.test(clause)) found.add(name);
    if (/\bjain\b/.test(clause)) diet = "jain";
    else if (diet !== "jain" && /(pure veg|\b(i am|i'm|main|mai|hum) (a )?(veg\b|vegetarian)|\bvegetarian (only|hoon|hu)\b)/.test(clause)) diet = "veg";
  }
  return { diet, excludeAllergens: [...found] as Constraints["excludeAllergens"], maxTotal: null };
}
