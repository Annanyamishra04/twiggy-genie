/** "1-25,30" to a set of intent ids. */
export function parseIds(text: string): Set<number> {
  const out = new Set<number>();
  for (const part of text.split(",")) {
    const m = /^\s*(\d+)(?:-(\d+))?\s*$/.exec(part);
    const from = Number(m?.[1]), to = Number(m?.[2] ?? m?.[1]);
    if (!m || from < 1 || to > 40 || from > to) throw new Error(`Bad --ids "${part}": use numbers 1-40, e.g. 1-25,30.`);
    for (let i = from; i <= to; i++) out.add(i);
  }
  return out;
}
