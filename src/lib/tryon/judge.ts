/**
 * The verdict on one try-on layer. Each part must pass on its own: an average can never hide a
 * failure (shorts that came out as long trousers fail, whatever the other scores).
 */
export interface CheckScores {
  person: { face: number; skin: number; hair: number; body: number };
  garment: { type: number; colour: number; pattern: number; length: number; details: number };
  anatomy: number;
  /** what the model saw worn in the result, e.g. "full-length trousers" */
  seenType?: string;
  seenLength?: string;
  /** what the model saw on the lower legs, e.g. "trousers" */
  legsCoveredBy?: string;
}

export const LIMITS = { face: 65, skin: 60, hair: 50, body: 55, type: 70, colour: 60, pattern: 55, length: 70, details: 40, anatomy: 50 } as const;

export function judge(s: CheckScores, expected?: { name: string; length?: string; /** a dress: nothing else is worn on the legs */ alone?: boolean }) {
  const vals = [...Object.values(s.person), ...Object.values(s.garment), s.anatomy];
  const score = Math.round(vals.reduce((a, x) => a + x, 0) / vals.length);
  const failed: string[] = [];
  const what = expected?.name ?? "the garment";
  if (s.garment.type < LIMITS.type) failed.push(`Wrong kind of garment: this should be ${what}${s.seenType ? `, but it came out as ${s.seenType}` : ""}.`);
  if (s.garment.length < LIMITS.length) failed.push(`Wrong length: ${expected?.length ? `it should be ${expected.length}` : "it does not match the garment"}${s.seenLength ? `, but it came out ${s.seenLength}` : ""}.`);
  if (expected?.alone && /\b(trousers?|pants|jeans|slacks|chinos)\b/i.test(s.legsCoveredBy ?? "") && !/\bno (trousers|pants|jeans)\b/i.test(s.legsCoveredBy ?? "")) failed.push("The trousers from the photo are still there under the dress.");
  if (s.garment.colour < LIMITS.colour) failed.push("The colour does not match the garment.");
  if (s.garment.pattern < LIMITS.pattern) failed.push("The pattern does not match the garment.");
  if (s.person.face < LIMITS.face) failed.push("The face does not look like the original photo.");
  if (s.person.skin < LIMITS.skin) failed.push("The skin tone changed.");
  if (s.person.body < LIMITS.body) failed.push("The body shape or pose changed.");
  if (s.anatomy < LIMITS.anatomy) failed.push("Hands, arms or legs look wrong.");
  const pass = failed.length === 0 && s.person.hair >= LIMITS.hair && s.garment.details >= LIMITS.details;
  return { score, pass, failed };
}

/** The length a garment should have, in plain words, from its type and name. */
export function expectedLength(type: string, name: string): string | undefined {
  const n = name.toLowerCase();
  const said = n.match(/\b(mini|midi|maxi|ankle[- ]length|full[- ]length|knee[- ]length|cropped|above the knee|below the knee|floor[- ]length|short[- ]sleeved?|long[- ]sleeved?|sleeveless)\b/);
  if (said) return said[0].replace(/-/g, " ");
  switch (type) {
    case "shorts":
      return "above the knee";
    case "trousers":
    case "jeans":
      return "full length, to the ankle";
    case "tshirt":
      return "short sleeves";
    case "saree":
    case "lehenga":
      return "floor length";
    default:
      return undefined;
  }
}

/** The exact title sent with the garment, e.g. "Navy athletic shorts, above the knee". */
export function garmentTitle(g: { name: string; type: string; colour?: string }) {
  let t = g.name.trim();
  if (g.colour && !t.toLowerCase().includes(g.colour.toLowerCase().split(/\s+/)[0])) t = `${g.colour} ${t.charAt(0).toLowerCase()}${t.slice(1)}`;
  const len = expectedLength(g.type, g.name);
  if (len && !t.toLowerCase().includes(len.split(",")[0])) t = `${t}, ${len}`;
  return t.charAt(0).toUpperCase() + t.slice(1);
}

/**
 * A dress needs its length and "worn on its own" in the title: without the length it was made as a
 * tunic over the trousers in the photo in 3 of 3 tries; with it, 5 of 5 came out right (1 Jan 2027).
 * The length comes from the name, else from the shape of the cut-out.
 */
export function dressTitle(g: { name: string; colour?: string; width?: number; height?: number }) {
  const base = garmentTitle({ name: g.name, type: "dress", colour: g.colour }).split(",")[0].slice(0, 40).trim();
  const long = /\b(maxi|ankle|full[- ]length|floor|gown|long dress)\b/i.test(g.name) || (!!g.width && !!g.height && g.height / g.width >= 2.3);
  const said = /\b(mini|midi)\b/i.exec(g.name)?.[1].toLowerCase();
  if (long) return `${base}, full-length, worn on its own, replacing the top and trousers`;
  return `${base}, ${said ? `${said} length` : "knee-length"}, worn on its own with bare legs, replacing the top and trousers`;
}
