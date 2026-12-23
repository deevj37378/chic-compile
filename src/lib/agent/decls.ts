/** Tool declarations for the stylist (Gemini function-calling format). Shared by server and browser. */
export type Json = Record<string, unknown>;

export type Decl = { name: string; description: string; parameters?: Json };

const S = (description: string, extra: Json = {}) => ({ type: "STRING", description, ...extra });
const ARR = (description: string) => ({ type: "ARRAY", items: { type: "STRING" }, description });
const N = (description: string) => ({ type: "NUMBER", description });
const B = (description: string) => ({ type: "BOOLEAN", description });
const obj = (properties: Json, required: string[] = []) => ({ type: "OBJECT", properties, required });

export const DECLARATIONS: Decl[] = [
  { name: "get_scene", description: "The exact current state: room, person, outfit on the figure, turn angle, lighting, try-ons left today, saved city, how the visitor likes to dress." },
  { name: "go_to_room", description: "Move the camera to a room.", parameters: obj({ room: S("closet, atelier or lookbook", { enum: ["closet", "atelier", "lookbook"] }) }, ["room"]) },
  { name: "turn_figure", description: "Turn the figure in the Atelier. 0 faces the viewer, 90 shows the left side, 180 the back. The figure can only turn as far as the generated views allow; the result says the real angle.", parameters: obj({ degrees: N("−180..180") }, ["degrees"]) },
  { name: "focus_on", description: "Point at a part of the figure while discussing it.", parameters: obj({ part: S("collar, shoulder, sleeve, waist, hem, trouser hem, shoes, face", { enum: ["collar", "shoulder", "sleeve", "waist", "hem", "trouser hem", "shoes", "face"] }), note: S("a few words shown next to the pointer") }, ["part"]) },
  { name: "set_lighting", description: "Change the room light so colours can be judged.", parameters: obj({ mode: S("daylight, evening or office", { enum: ["daylight", "evening", "office"] }) }, ["mode"]) },
  { name: "find_garments", description: "Search the visitor's closet. Returns ids, names, types, colours, formality, warmth, availability and wear history.", parameters: obj({ query: S("words to match in name, colour, pattern or fabric"), type: S("garment type, e.g. shirt, trousers, dress, kurta, saree, jacket, shoes"), formality: S("casual, smart-casual, formal or festive"), include_unavailable: B("also list pieces in the laundry, being repaired or not available") }) },
  { name: "get_weather", description: "Forecast for a place and date (up to 16 days ahead). Uses the saved city when no city is given.", parameters: obj({ city: S("city name"), date: S("YYYY-MM-DD; default today") }) },
  {
    name: "plan_outfits",
    description: "Generate outfit candidates from the visitor's own available clothes, in code: every valid combination checked against occasion formality and the day's weather, minus rejected outfits. Returns up to 12 candidates with scores and notes for you to rank. Never invent garments: only use ids returned here.",
    parameters: obj({ formality: S("casual, smart-casual, formal or festive"), date: S("YYYY-MM-DD for the weather"), city: S("city for the weather"), must_include: ARR("garment ids that must be in every outfit"), exclude: ARR("garment ids to leave out"), avoid_recent: B("prefer pieces not worn lately") }),
  },
  { name: "show_outfit_options", description: "Show up to three outfits to the visitor as cards, each with a title and a one-sentence reason. Use before trying one on.", parameters: obj({ options: { type: "ARRAY", items: obj({ title: S("short title, e.g. 'Safe', 'Elevated', 'Bold' or 'Rain-ready'"), reason: S("one sentence about the clothes"), garment_ids: ARR("ids from plan_outfits or find_garments") }, ["title", "reason", "garment_ids"]) } }, ["options"]) },
  { name: "try_on", description: "Put garments on the visitor's figure in the Atelier using the real try-on service. Takes 15–60 seconds per new layer; layers made before are reused free. Returns timings, an automatic accuracy check (0–100) and any issues it found. Shoes, bags and jewellery are shown beside the figure.", parameters: obj({ garment_ids: ARR("ids of the garments to wear"), reason: S("why this outfit, one sentence") }, ["garment_ids"]) },
  { name: "swap_garment", description: "Change one piece of the outfit on the figure and try the result on.", parameters: obj({ remove_id: S("garment id to take off (optional)"), add_id: S("garment id to put on") }, ["add_id"]) },
  { name: "design_versions", description: "The fashion designer's three versions of one outfit from the visitor's own clothes: safe, elevated and bold. Returns the three outfits with the change made in each, computed in code; explain each change.", parameters: obj({ garment_ids: ARR("the outfit to start from; default the one on the figure") }) },
  { name: "rescue_garment", description: "Three outfits built around one neglected garment. Without an id, picks the piece worn least recently.", parameters: obj({ garment_id: S("garment id") }) },
  { name: "compare_looks", description: "Show up to three saved looks side by side.", parameters: obj({ look_ids: ARR("saved look ids; default the latest three") }) },
  { name: "list_looks", description: "Saved looks with their ids, names and garments." },
  { name: "wear_look", description: "Put a saved look back on the figure (free: its layers are cached).", parameters: obj({ look_id: S("saved look id") }, ["look_id"]) },
  { name: "save_look", description: "Save the outfit on the figure to the Lookbook.", parameters: obj({ name: S("a short name") }) },
  { name: "plan_day", description: "Put an outfit on the week planner for a date.", parameters: obj({ date: S("YYYY-MM-DD"), look_id: S("saved look id"), garment_ids: ARR("or garment ids"), note: S("e.g. 'Interview 10am'") }, ["date"]) },
  { name: "plan_week", description: "Plan several days at once without repeating pieces where possible, using each day's forecast. Returns the plan; set save to write it to the planner.", parameters: obj({ start_date: S("YYYY-MM-DD"), days: N("1..7"), formality: S("for every day"), city: S("for the weather"), save: B("write to the planner") }, ["start_date", "days"]) },
  { name: "pack_trip", description: "The fewest pieces to pack for a trip, re-wearing where possible, with the forecast for the destination.", parameters: obj({ city: S("destination"), start_date: S("YYYY-MM-DD"), days: N("1..14"), formality: S("main dress code") }, ["city", "start_date", "days"]) },
  { name: "set_availability", description: "Mark garments as in the laundry, being repaired, unavailable (lent, packed) or available again. Unavailable pieces are left out of every outfit and plan until they are available.", parameters: obj({ garment_ids: ARR("ids"), status: S("new status", { enum: ["available", "laundry", "repair", "unavailable"] }) }, ["garment_ids", "status"]) },
  { name: "mark_worn", description: "Record that garments were worn on a date (default today). Used for wear counts and cost per wear.", parameters: obj({ garment_ids: ARR("ids; default the outfit on the figure"), date: S("YYYY-MM-DD") }) },
  { name: "what_to_buy", description: "Real gaps in the closet: each candidate is tested against the actual clothes in code and comes with the number of new outfits it would create. Suggest a description and a search, never a specific product, price or shop." },
  { name: "remember_preference", description: "Save something the visitor told you about their taste, so you do not repeat a rejected idea.", parameters: obj({ text: S("e.g. 'Does not like yellow', 'Prefers flat shoes', 'Dresses in menswear'"), kind: S("like, dislike, rule or fact", { enum: ["like", "dislike", "rule", "fact"] }) }, ["text", "kind"]) },
  { name: "reject_outfit", description: "Record that the visitor rejected an outfit, so it is never suggested again.", parameters: obj({ garment_ids: ARR("the rejected outfit's garment ids"), reason: S("why, in their words") }, ["garment_ids"]) },
  { name: "set_city", description: "Save the visitor's city for weather.", parameters: obj({ city: S("city name") }, ["city"]) },
  { name: "set_dress_style", description: "Save how the visitor likes to dress, in their words (e.g. 'menswear', 'womenswear', 'both', 'mostly Indian wear').", parameters: obj({ style: S("their words") }, ["style"]) },
];

