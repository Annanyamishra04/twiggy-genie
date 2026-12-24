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

// "under 300", "budget is 500", "200 ke andar". Never times or distances ("under 30 minutes").
const CAPS = [
  /(?:under|below|within|less than|max(?:imum)?(?: of)?|up ?to|budget(?: is| of)?)\s*(?:rs\.?|inr|₹)?\s*(\d[\d,]*)(?![\d,]*\s*(?:min|hour|hr|km|people|person|item))/,
  /(?:rs\.?|inr|₹)?\s*(\d[\d,]*)\s*(?:rs|rupees?|rupaye)?\s*(?:ke andar|se kam|tak\b|max\b)/,
];

/** The newest price limit among the last 5 user messages (oldest first), so an old one does not stick for ever. */
export function priceCap(texts: string[]): number | null {
  for (const text of texts.slice(-5).reverse()) {
    for (const re of CAPS) {
      const n = Number(re.exec(text.toLowerCase())?.[1]?.replace(/,/g, ""));
      if (n > 0) return n;
    }
  }
  return null;
}

/**
 * Denials such as "I'm not allergic to peanuts" or "I'm not Jain" are removed before keywords are read.
 * Deliberately narrow (a stated subject, and only the foods named), because wrongly loosening is the worse error.
 */
const FOOD = `(?:${Object.values(WORDS).map((re) => re.source).join("|")})s?`;
const I_AM_NOT = "\\b(?:(?:i am|i'm|im|we are|we're) not|i'm really not)";
const DENIALS = [
  new RegExp(`${I_AM_NOT} (?:really |actually )?allergic to (?:${FOOD})(?: n?or (?:${FOOD}))*`, "g"),
  new RegExp(`(?:${I_AM_NOT}|(?<=(?:^|,) ?)not) (?:a )?(?:jain|pure veg)\\b`, "g"),
];

export function declared(texts: string[]): Constraints {
  const found = new Set<string>();
  let diet: Constraints["diet"] = null;
  const said = texts.join(". ").toLowerCase().replace(/’/g, "'");
  for (const sentence of said.split(/[.;!?\n]|\bbut\b|\blekin\b/)) {
    const clause = DENIALS.reduce((text, re) => text.replace(re, " "), sentence.trim());
    if (AVOID.test(clause)) for (const [name, re] of Object.entries(WORDS)) if (re.test(clause)) found.add(name);
    if (/\bjain\b/.test(clause)) diet = "jain";
    else if (diet !== "jain" && /(pure veg|\b(i am|i'm|main|mai|hum) (a )?(veg\b|vegetarian)|\bvegetarian (only|hoon|hu)\b)/.test(clause)) diet = "veg";
  }
  return { diet, excludeAllergens: [...found] as Constraints["excludeAllergens"], maxTotal: priceCap(texts) };
}
