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
const NEGATED = /n't\b|\b(dont|not|never|no need|mat|nahi|nahin|na karo|without)\b/;

export function cancelIntent(message: string): "yes" | "no" | "unclear" | "none" {
  const text = message.toLowerCase().replace(/’/g, "'").replace(/[.,!?]+/g, " ").replace(/i'd/g, "i 'd").replace(/\s+/g, " ").trim();
  if (!/cancel/.test(text)) return "none";
  if (NEGATED.test(text)) return "no";
  return PLAIN.some((p) => p.test(text)) ? "yes" : "unclear";
}
