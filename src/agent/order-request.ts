/**
 * Is this a plain request to order a meal, which authorises picking the dish? Deliberately narrow:
 * a command plus a meal word. Anything that asks for ideas, is negated, or is vague is left to the model.
 */
const MEAL = "(?:lunch|dinner|breakfast|brunch|snack|meal|khana|nashta)";
const NOT_AN_ORDER = /\b(suggest\w*|recommend\w*|options?|ideas?|show|list|menu|what|which|dikha\w*|bata\w*|don't|dont|do not|mat|nahi|cancel|track)\b|\?/;
const COMMANDS = [
  new RegExp(`^(?:(?:please|pls|hey genie|genie) )?(?:(?:can|could) you )?(?:please )?(?:get|order|bring|grab|book)\\b.*\\b${MEAL}\\b`),
  new RegExp(`\\b${MEAL}\\b.*\\b(?:order (?:kar ?do|karo)|mangwa ?do|manga ?do|mangao)\\b`),
];

export function isOrderRequest(message: string): boolean {
  const text = message.toLowerCase().replace(/’/g, "'").replace(/\s+/g, " ").trim();
  return !NOT_AN_ORDER.test(text) && COMMANDS.some((re) => re.test(text));
}
