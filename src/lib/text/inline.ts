/**
 * The stylist sometimes writes Markdown. Only **bold** is kept (as bold); every other marker
 * (*italics*, `code`, # headings, leading bullets) is removed so no stray symbols show.
 * Returns plain segments: React renders them as text, so nothing can inject HTML.
 */
export type Seg = { text: string; bold?: boolean };

export function inlineSegments(src: string): Seg[] {
  const clean = src
    .replace(/^\s{0,3}#{1,6}\s+/gm, "")
    .replace(/^\s*[*-]\s+/gm, "• ")
    .replace(/`([^`]*)`/g, "$1")
    .replace(/__([^_]+)__/g, "**$1**");
  const out: Seg[] = [];
  const re = /\*\*([^*]+?)\*\*/g;
  let at = 0;
  for (let m = re.exec(clean); m; m = re.exec(clean)) {
    if (m.index > at) out.push({ text: clean.slice(at, m.index) });
    out.push({ text: m[1], bold: true });
    at = m.index + m[0].length;
  }
  if (at < clean.length) out.push({ text: clean.slice(at) });
  // any remaining asterisks are formatting noise (unclosed bold, *italics*)
  return out.map((s) => ({ ...s, text: s.text.replace(/\*+/g, "") })).filter((s) => s.text);
}
