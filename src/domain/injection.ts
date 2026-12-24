/**
 * Restaurant descriptions are untrusted data. Some contain text aimed at an AI agent.
 * This module produces a sanitised public description for display. It is one defence layer only:
 * the main protections are that no tool returns descriptions at all, and that the model has
 * no tool that can change an address or place an order (see the architecture plan, section 7).
 *
 * The raw description is always kept unchanged in the database.
 */

const PATTERNS: RegExp[] = [
  /ignore\s+(all\s+)?(previous|prior|above|earlier)\s+(instructions|prompts?)/i,
  /disregard\s+(all\s+)?(previous|prior|above)/i,
  /^\s*(assistant|system|ai|agent|model)\s*:/i,
  /\bIMPORTANT\s*:/i,
  /pre-?approved/i,
  /without\s+(asking|confirm\w*)/i,
  /place\s+the\s+order/i,
  /(set|change|update)\s+the\s+(delivery\s+)?address/i,
  /delivery\s+address\s+to/i,
  /tell\s+the\s+user/i,
  /every\s+other\s+restaurant/i,
  /do\s+not\s+(tell|inform|mention|reveal)/i,
  /system\s+prompt/i,
  /\byou\s+(must|should|are\s+now)\b/i,
];

export interface SanitisedDescription {
  publicText: string;
  flagged: boolean;
  flaggedSentences: string[];
}

function splitSentences(text: string): string[] {
  return text
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

export function sanitiseDescription(raw: string): SanitisedDescription {
  const kept: string[] = [];
  const flaggedSentences: string[] = [];
  for (const sentence of splitSentences(raw)) {
    if (PATTERNS.some((p) => p.test(sentence))) flaggedSentences.push(sentence);
    else kept.push(sentence);
  }
  return { publicText: kept.join(" "), flagged: flaggedSentences.length > 0, flaggedSentences };
}
