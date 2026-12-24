/**
 * Did this message clearly ask to cancel an order? An allowlist: anything but a plain command is not a yes,
 * because a missed cancellation can be repeated and a wrong one cannot be undone.
 */
export const CANCEL_QUESTION = "Do you want to cancel your order? If yes, send “cancel my order”.";

const PLAIN = [
  /^(yes )?(please |pls )?((can|could) you )?(please )?cancel (my |the |this |that )?((last|latest|current) )?order( please| pls| now)?$/,
  /^(yes )?i (want|need|would like|'d like) to cancel (my |the |this )?((last|latest|current) )?order( please)?$/,
  /^(haan |yes )?(please )?(mera |my )?order cancel (kar ?do|karo|kar dijiye|kar dena)( please)?$/,
];
const NEGATED = /n't\b|\b(dont|cant|wont|not|never|no need|stop|rather than|mat|mt|nahi|nahin|nai|nhi|na|without)\b/;

export function cancelIntent(message: string): "yes" | "no" | "unclear" | "none" {
  const text = message.toLowerCase().replace(/’/g, "'").replace(/[.,!?]+/g, " ").replace(/i'd/g, "i 'd").replace(/\s+/g, " ").trim();
  if (!/cancel/.test(text)) return "none";
  // A closing "na" after the verb is a softener ("kar do na"), not "no". "cancel na karna" keeps its negation.
  if (NEGATED.test(text.replace(/\b(kar ?do|karo|kar dijiye|kar dena) na( please)?$/, "$1$2"))) return "no";
  return PLAIN.some((p) => p.test(text.replace(/ na( please)?$/, "$1"))) ? "yes" : "unclear";
}

/** Unclear and plainly about cancelling an order (not, say, "cancel the paneer"): ask without calling the model. */
export function mustAskAboutCancel(message: string): boolean {
  const text = message.toLowerCase().replace(/[.,!?]+/g, " ").replace(/\s+/g, " ").trim();
  const bare = /^(please )?cancel( it| this| that| kar ?do| karo)?( na)?( please)?$/.test(text);
  return cancelIntent(message) === "unclear" && (bare || /\border\b/.test(text));
}
