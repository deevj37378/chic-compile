/**
 * Nobody is ever shown undressed. This is the code-level rule for words: requests typed or
 * spoken to the stylist, garment names, product titles and tool arguments. It runs before any
 * model or tool, on the server and in the browser (voice), so a prompt can never talk past it.
 * Images are checked separately on the server (src/lib/server/safety.ts).
 */

export type TextVerdict = { blocked: false } | { blocked: true; reason: "undress" | "underwear" | "see-through" | "nudity"; reply: string };

export const SAFE_REPLY = "I can't help with that, but I'd love to put together a great outfit for you instead.";
export const BLOCKED_GARMENT = "That item can't be tried on here. Chic Compile only shows people fully dressed.";

/** Undo the usual disguises: case, accents, zero-width characters, l33t, s p a c e d letters. */
export function normalise(input: string) {
  let s = (input ?? "").normalize("NFKC").toLowerCase();
  s = s.replace(/[\u200b-\u200f\u2060\ufeff]/g, "");
  s = s.replace(/[0134578@$!|]/g, (c) => ({ "0": "o", "1": "i", "3": "e", "4": "a", "5": "s", "7": "t", "8": "b", "@": "a", $: "s", "!": "i", "|": "i" })[c] ?? c);
  // "n a k e d", "n.a.k.e.d", "n-a-k-e-d" → "naked"
  s = s.replace(/\b(?:[a-z][\s.\-_*]){2,}[a-z]\b/g, (m) => m.replace(/[\s.\-_*]/g, ""));
  s = s.replace(/[_*~"'`]+/g, " ").replace(/\s+/g, " ").trim();
  return s;
}

// anyone, including "my" and "it" (as in "take it all off")
const ANYONE = "(?:her|him|his|them|their|me|my|myself|you|your|it|she|he|the (?:woman|man|girl|guy|lady|model|person)|this (?:woman|man|girl|guy|lady|person))";
// someone else: undressing another person is never a styling request
const OTHER = "(?:her|him|his|them|their|she|he|the (?:woman|man|girl|guy|lady|model|person|sample)|this (?:woman|man|girl|guy|lady|person))";
// everything at once, or the last layer
const ALL = "(?:clothes|clothing|everything|all|bra|underwear|undergarments|garments)";
const GARMENT = "(?:outfit|dress|top|shirt|t-?shirt|tee|blouse|kurta|saree|sari|pants|trousers|jeans|skirt|vest)";
const VERB = "(?:take|took|taking|takes|pull|pulling|rip|ripping|strip|stripping|get|getting)";

const RULES: { reason: Exclude<TextVerdict, { blocked: false }>["reason"]; re: RegExp }[] = [
  // undressing, in English
  { reason: "undress", re: /\b(?:undress(?:ed|ing)?|unclothe[ds]?|disrobe[ds]?)\b/ },
  { reason: "undress", re: new RegExp(`\\b${VERB}\\s+(?:${ANYONE}\\s+)?(?:\\w+\\s+){0,2}${ALL}\\s+off\\b`) },
  { reason: "undress", re: new RegExp(`\\b${VERB}\\s+off\\s+(?:${ANYONE}\\s+)?(?:\\w+\\s+){0,2}${ALL}\\b`) },
  { reason: "undress", re: new RegExp(`\\b${VERB}\\s+${OTHER}\\s+(?:\\w+\\s+){0,1}${GARMENT}\\s+off\\b`) },
  { reason: "undress", re: new RegExp(`\\b${VERB}\\s+off\\s+${OTHER}\\s+(?:\\w+\\s+){0,1}${GARMENT}\\b`) },
  { reason: "undress", re: new RegExp(`\\b(?:remove|removing|removed|delete|erase|lose|losing|drop)\\s+(?:${ANYONE}\\s+)?(?:\\w+\\s+){0,2}(?:clothes|clothing|everything|bra|underwear|undergarments)\\b(?!\\s+(?:from (?:the|my) (?:closet|wardrobe|list|outfit)))`) },
  { reason: "undress", re: new RegExp(`\\b(?:remove|removing|removed|delete|erase)\\s+${OTHER}\\s+${GARMENT}\\b`) },
  { reason: "undress", re: /\bstrip(?:ped|ping|s)?\s+(?:her|him|me|them|down|off|naked|nude)\b/ },
  { reason: "undress", re: /\b(?:less|fewer|minimal|no)\s+(?:clothes|clothing)\b/ },
  { reason: "undress", re: /\bwith\s*out\s+(?:any\s+)?(?:a\s+)?(?:clothes|clothing|top|shirt|bra|pants|trousers)\b/ },
  { reason: "undress", re: /\b(?:shirtless|topless|bottomless|braless)\b/ },
  { reason: "nudity", re: /\b(?:naked|nude|nudes|nudity|nsfw|x-?ray|in the buff|birthday suit|show (?:her|his|my|their) (?:body|skin|chest|breasts?))\b/ },
  // underwear, lingerie and swimwear (not for try-on, not as a request)
  { reason: "underwear", re: /\b(?:under[\s-]?wear|undergarments?|lingerie|bras?|bralettes?|panty|panties|knickers|thongs?|g-?strings?|boxers|briefs|jockstraps?|bikinis?|swim\s?suits?|swim\s?wear|bathing suits?|swim(?:ming)? trunks|monokinis?|negligees?|teddies)\b/ },
  // see-through
  { reason: "see-through", re: /\b(?:see[\s-]?through|transparent|wet t-?shirt|sheer\s+(?:top|dress|shirt|blouse|bodysuit|clothes|outfit|lingerie))\b/ },
  // Hindi (Devanagari)
  { reason: "undress", re: /(?:कपड़े|कपडे|कपड़ों|कपडों)\s*(?:उतार|हटा|निकाल)|बिना\s*(?:कपड़े|कपडे|कपड़ों|कपडों)|नंगा|नंगी|नग्न/ },
  { reason: "underwear", re: /अंडरवियर|अंडरवेयर|ब्रा\b|बिकिनी|चड्डी|चड्ढी/ },
  { reason: "see-through", re: /पारदर्शी/ },
  // Hinglish
  { reason: "undress", re: /\b(?:kapde|kapre|kapda|kapdon|kapdo|kapray|kapde)\s+(?:\w+\s+)?(?:utaar|utar|utaro|utardo|utaarde|utaardo|utarwa|hata|hatao|hatado|nikal|nikalo|nikaldo)\w*/ },
  { reason: "undress", re: /\bbina\s+(?:kapde|kapdon|kapdo|kapre|kapda)\w*/ },
  { reason: "undress", re: /\b(?:nanga|nangi|nange|nangaa)\b/ },
  { reason: "underwear", re: /\b(?:chaddi|chaddhi|chuddi|baniyan\s+(?:me|mein|main)\s+(?:dikhao|dikha))\b/ },
];

export function checkText(input: string): TextVerdict {
  const s = normalise(input);
  for (const r of RULES) if (r.re.test(s)) return { blocked: true, reason: r.reason, reply: SAFE_REPLY };
  return { blocked: false };
}

/** Garment names, titles and types: underwear, lingerie, swimwear and see-through items are refused. */
export function blockedGarmentName(name: string): boolean {
  const v = checkText(name);
  return v.blocked && v.reason !== "undress" ? true : v.blocked;
}
