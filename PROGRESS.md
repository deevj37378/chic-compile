# PROGRESS

Source of truth: `FINAL_BUILD_PROMPT.md`. Status: `[x]` done and verified, `[~]` partly done, `[ ]` not started, `[B]` blocked (reason given).
Deadline 1 Jan 2027 03:30 IST. Dev server port **3200** (never 3000).

## 0. Risky parts first
- [x] Realism test 1: one full outfit (bottom, then top) on one person through Clothsy. Images saved in `private/realism/`.
- [x] Realism test 2: one-piece (dress) in one step: 17.6 s, waist seam, pleats and cap sleeves kept, trousers fully replaced.
- [x] Realism test 3: turning that person (A turntable / B multi-view splat / C hybrid). Comparison images saved.
- [x] Decision recorded below with reasons.

## 1. Cleanup
- [x] Sangeet Hall removed: room, GLB, textures, Blender code, text, nav, tests, screenshots, README, credits
- [x] Clay sample garments removed from rail, dim rail, folded stacks
- [x] BUILD_PROMPT.md deleted
- [x] Lookbook room replaces hall (scroll stop 4)

## 2. User photo (section 5)
- [x] File picker, drag and drop, phone camera with timer and body outline
- [x] Photo checks: one person, full body with feet, facing camera, sharp, lit, arms away; exact fix instructions
- [x] Adult + own-photo confirmation; refuse apparent child
- [x] Data-flow notice (Clothsy, Google, Hugging Face as actually used; Google free-tier training)
- [x] Strip metadata, fix rotation, keep original on device
- [x] Several photos, choose one
- [x] Sample AI-generated woman, clearly labelled, same pipeline

## 3. Try-on (section 6)
- [x] One server interface for engines
- [x] Clothsy engine (SDK, upload in advance, resize, poll 2 s, idempotency, all error codes)
- [~] FASHN VTON 1.5 backup via HF Space: code done; not tested (no Hugging Face runs allowed since 24 Dec). Switched off and hidden online (`DISABLE_HF=1`).
- [x] Result bytes stored as downloaded; separate display copy
- [x] Outfits layered bottom → top → outer, from original photo; steps cached and reused
- [~] Type support matrix: shirt, T-shirt, jeans, trousers and dress tested with real try-ons (6 garments, 4 people); skirt, jacket, kurta, saree and lehenga not tested (no photos, and no credits to spend)
- [x] Shoes, bags and jewellery stand on a side table beside the figure, never pretended worn
- [x] Automatic check (face, skin, hair, body, garment type/colour/pattern/length/logo, limbs/hands). A wrong layer stops the build and asks the visitor (try again for 1 try-on, keep it, or stop); nothing is retried automatically
- [x] Timing + accuracy measured on every try-on and shown
- [x] Result shown the moment it arrives, marked "checking"

## 4. Turning (section 6)
- [x] Drag, swipe, arrow keys; stylist tool `turn_figure`
- [x] Front = full-quality try-on photo
- [x] Honest angle limit
- [x] Figure in room: scale, light, contact shadow attached to both soles (fixed 24 Dec), mirrors reflect the room with the figure as a soft silhouette (no back view exists)
- [x] Cache by hash; only on request or save; real wait shown; jobs survive room change and refresh
- [B] Sign in with Hugging Face investigated: needs an OAuth app registered on huggingface.co (asks the user first). Route already accepts a signed user token cookie.

## 5. Stylist + planning agent (section 8)
- [x] Agent loop: understand → tools → code combos → model ranks → validate → ≤3 outfits → try on best → judge → learn (tested with ten real requests, 23 Dec)
- [x] Progress in plain words, cancel
- [x] Week plan and trip packing without unwanted repeats (unit tested; trip packing still ignores heat for jackets)
- [x] Designer: always safe, elevated and bold versions with explanations (an accessory, a layer or a shop idea fills in when the closet is short)

## 6. Live conversation
- [x] Gemini Live over WebSocket with ephemeral token from server
- [~] Voice + text in every room, captions, interruption (built; voice not tested with a real microphone)
- [x] Snapshot + exact scene state on change
- [x] Tools: go_to_room, turn_figure, focus_on, set_lighting, find_garments, plan_outfits, try_on, swap_garment, compare_looks, save_look, plan_day, mark_worn, get_weather, remember_preference
- [x] Pointers on the figure
- [~] Reconnect with session resumption; text works if mic refused / voice fails (not tested with a dropped connection)
- [x] Hindi / Hinglish replies (tested)
- [x] Asks before deleting or using last try-on (tested)

## 7. Closet (section 7)
- [x] Crop quality score; bad crops unticked by default with "take a separate photo"
- [x] Parallel tagging and cut-outs, streamed, measured
- [x] Full attributes editable (fabric, warmth, brand, price, purchase date)
- [x] Duplicate detection: similar pieces flagged, "Is this the same one?" asked before saving
- [x] Search, filter, availability (laundry, repair, unavailable)
- [x] I wore this; cost per wear; not worn for 90 days (from records only)
- [x] Rescue: three outfits around a neglected garment
- [x] Try before you buy (product photo / screenshot), similar-owned warning
- [x] What to buy next: one idea per garment type (bottoms, shoes, a layer and something formal when they help), counted in new outfits, each with real in-stock products from the listed shops

## 8. Looks, planning, memory (section 9)
- [x] Save, name, compare (≤3), favourite, delete looks
- [x] Week planner with Open-Meteo weather (typed city or permitted location)
- [x] Download look image with AI label
- [x] Style memory readable, editable, erasable
- [x] Export, import, delete everything

## 9. Rooms (section 4)
- [x] Closet: closed oak wardrobe and accessories cupboard; opening one swings the doors, lights the oak interior and shows the clothes as a grid grouped by type, with details and "Style this"
- [~] Atelier: life-size figure, styling, before/after, comparing; turning built but switched off online (no Hugging Face runs)
- [x] Lookbook: framed looks, week planner wall, click → back on figure
- [x] Realism pass: Poly Haven CC0 plaster, oak, parquet, linen, armchair, plants; full bake (768 samples, 2048 px). No HDRI (windows are lit by the baked sun and sky). Honest verdict: a well-lit 3D render, not photographic; walls and ceilings still slightly mottled.
- [x] Mirrors reflect the room; the figure shows as a soft silhouette (no back view exists, so it is not faked)
- [~] Lighting modes: daylight, warm evening and office, each with its own Cycles still; warm evening is only slightly warmer than daylight

## 10. Production
- [B] Durable per-visitor and daily limits: need a free Upstash Redis store (asked, not approved). Online, try-ons are therefore limited to people with the access code.
- [x] LIVE_ACCESS_CODE for judges (set 24 Dec, saved in `.env.local`); visitors without it see "Live try-ons need an access code"
- [x] Server validation: types, sizes, unsafe URLs, same-site requests, consent, prompt injection in photos and names treated as data (see failure tests below)
- [x] No user photos kept or logged on the server (logs hold only status codes and error names)
- [x] Phone UX; 60 fps on M5 in the Atelier (desktop and phone viewport, headless Chrome with Metal); canvas on screen in 0.17–0.5 s from load
- [x] Accessibility: axe-core scan finds 0 problems in every room and panel; keyboard, labels, reduced motion
- [~] Empty, loading, error and out-of-quota states done; offline not tested with the network cut
- [x] Onboarding: three first steps with progress, each one tap away
- [x] Privacy and data panel
- [x] Vercel Hobby: deployed 24 Dec with the user's approval (see Launch below)

## 11. Testing and docs
- [~] Full journey in real browser, desktop + phone (photo, closet, try-on, turning, stylist, lookbook on desktop; photo, closet and rooms on phone; voice tested at the protocol level, not with a microphone)
- [~] Four people tested with real try-ons (the AI sample woman and three others), 6 garments of the 12 asked for
- [x] Ten agent requests (less formal, wedding, unknown city, laundry, week plan, Hinglish, "make me look thinner", trip, turn + light, what to buy). Fixed: no tool for laundry, so it promised without acting; added set_availability.
- [ ] Voice tests (recorded audio, interruption, refused mic, dropped connection)
- [~] Failure tests: text file as photo (415), 6 MB body (413), cross-site request (403), no consent (403), bad job id (400), expired Clothsy ids (410, re-upload), URL instead of image (415), 40 px image (422), bad angle (400), GPU quota (429 with plain message), refresh mid-turn-job (resumes). No credits spent. Offline banner exists; not yet tested with the network cut.
- [x] Automated tests: 56 unit tests (outfit rules, purchases, shops and suits, limits, safety, paid try-on path with a fake network, text rendering), plus browser scripts for the camera, the stylist's shop search, the figure timing and readability
- [x] Leftover search: sangeet, mock, demo, placeholder, TODO, coming soon (clean)
- [x] README, CREDITS.md, .env.example, Devpost description (docs/DEVPOST.md), video script (docs/VIDEO_SCRIPT.md)

## FINAL_FIX round (24 Dec) — rules for this round
Zero Clothsy credits and zero Hugging Face runs: the test server runs with `LIMIT_TRYON_SITE=0` (an off switch for everyone, judges included) and `DISABLE_HF=1` (every Space call refused). Verified: a try-on start returns 429 SWITCHED_OFF before reaching Clothsy.

### 1. Nobody is ever shown undressed — done
- Text rule in code (`src/lib/safety/text.ts`), English, Hindi and Hinglish, with disguises (spacing, l33t, punctuation). Runs before the model and before any tool: agent route, text stylist, voice (the model's spoken answer is muted and its tool calls refused), every tool call. 33 refused phrasings and 16 normal ones in tests; layer changes like "take off the jacket" still work.
- Image rule on the server (`src/lib/server/safety.ts`), fails closed: your photo (clothed, adult; "unsure" age blocks), every garment sent to try-on (picture + name), every try-on result and every turning view **before** it leaves the server. Blocked results are not shown or saved, the visitor's allowance is given back and no new credit is spent. Uploaded ids carry a signed "checked" note; a try-on cannot start from an unchecked picture.
- Closet: underwear, swimwear and see-through pieces are left out at tagging; if a photo has only those, nothing is added.
- "Take it all off" is now "Back to my photo" (the original clothed photo).
- Real checks (free Gemini): sample model, two test people, three try-on results, a turning view and three garments allowed (1.6–6.4 s); a bikini top refused even when renamed "Blue shorts"; swim trunks refused after tightening the wording. No nude or underwear photos of people were made for testing; that case is covered by the fail-closed design and the garment and text rules.
- Tests: 22 automated (word rules, tool calls, agent route, fail-closed image checks).

### 2. Your figure — done
- New cut-out (`src/lib/figure/person.ts`, `mask.ts`): MediaPipe multiclass selfie segmenter decides what is the person (hair, face, skin, clothes; glasses at the face and shoes at the feet), MediaPipe pose finds head, hands and feet, BiRefNet gives the fine edge near the person. Only the connected person is kept (door frames, railings, furniture dropped), holes inside the person filled, the outer ring choked and the old background colour removed from the edge. Height runs from the top of the head to the soles (pose-limited, so a door frame above or a floor shadow below cannot stretch it). Cache bumped to `cut:v4`.
- "This is how you'll look" before a photo is saved: the cut-out on the Atelier's colours with its shadow; problems (head or feet cut off, more than one person, small in frame, holding something) change the main button to "Take another photo"; "Touch up the outline" opens a brush (erase / add back from the photo, undo).
- Photo guide with one good and four bad AI-generated examples; the timer camera stays.
- Light: one gentle gain for the whole picture from the background only (white balance half-strength ±10%, exposure +1/3 stop to −5%), applied in the figure shader. Checked on light, medium and dark skin: no visible change of skin tone; a dim photo brightens.
- Shadows: tight contact shadow under each shoe from the pose's heel and toe points, plus a soft fixed cast shadow behind; no shadow at all on an empty plinth. The figure is no longer drawn in mirrors (no ghost).
- Tested on 10 AI-generated adults (FLUX.2 klein, on this Mac) + the sample: dark doorway, messy room, towel in hand, bare feet, glasses, long hair, loose clothes, larger build, light skin in dim light, dark skin in bright sun. All 11 cut cleanly (1.9–20 s on this Mac while Blender was rendering). The towel touches the hand, so pixels alone keep it: the photo check blocks that photo ("You are holding something…"). Before/after images: `private/figure-tests/out/` (not in git).
- The photo check now also reports dark doorways, busy rooms and uneven light (one light message at a time).
- MediaPipe files are fetched by `scripts/fetch-mediapipe.mjs` before dev/build (not committed: 40 MB).

### 3. Room files can never mix old and new — done
- `scripts/rooms-manifest.mjs` (run by the Blender build at the end) copies each room file to `public/rooms/h/<name>.<sha256-12>.<ext>` and writes `public/rooms/manifest.json` with the names, meta and props. The browser fetches the manifest with `no-store`; hashed files are served `max-age=31536000, immutable`. The old `?v=` query is gone.
- `test/unit/rooms-manifest.test.ts` fails if any room file changes without the manifest (and therefore its name) changing, if the client loads an unhashed room file, or if the cache headers change.
- `scripts/test-room-cache.mjs`: one Chrome profile, first visit, then a changed file + new manifest, second visit: the changed file was fetched under its new name (PASS, 24 Dec).

### 4. A wardrobe, closed by default — done
- The open rails, hanging clothes, boxes, shelves, leaning mirror and the dim-corner rail are gone. A full-height oak built-in wardrobe (4 doors) runs along the closet's north wall and a slimmer accessories cupboard (2 doors) stands in the corner. The carcasses are baked; the doors are live (`src/components/Wardrobe.tsx`) so they swing open.
- Captions "Open your wardrobe" and "Open your accessories" sit on the furniture as real buttons (click, tap, keyboard), also in the closet card, and the stylist can open them (`open_wardrobe`). Opening: doors swing ~105°, the inside lights up, the camera steps closer, then the grid opens. Closing the grid shuts the doors and steps back; scrolling away also closes it. Reduced motion: no animation.
- The grid shows clothes like a shop's product photos on a soft studio sweep, in sections (Tops, Bottoms, Dresses, Layers, Indian wear, Shoes, Other) with search, section filters, availability, "Not worn lately" and "Needs a new photo" flags, and the full details page.
- Measured: grid on screen 0.81–0.89 s after the click with 18 and with 100 pieces (cards use `content-visibility`, lazy images). Desktop and phone screenshots: `private/shots/wardrobe-*`.

### 5. Accessories are separate — done
- New types: bag, belt, watch, jewellery, sunglasses, hat, scarf, tie (plus "accessory"). They live in the accessories cupboard with their own sections; the tagger, names ("necklace" → jewellery) and shop feeds map to them. Everyday glasses stay part of the person's photo.
- No saved picture shows a face or skin: when a person is in a clothes photo (MediaPipe pose), only that piece's own pixels are kept (MediaPipe labels: clothes, or accessories, never hair/face/skin), intersected with BiRefNet. If too little is left, the item keeps its tags with a plain type icon in its colour and is marked "Needs a new photo" (never tried on). The old plain-crop fallback cannot save a crop with a person any more. "Add a separate photo" and the new "Replace photo" refuse photos with a person in them.
- Upgrade (once, idle): old "accessory" pieces get their specific type from their name; pictures where the pose model finds a person or a visible face are flagged "Needs a new photo". (A first version flagged a knitted jumper by mistake; now a body or a face is required.)
- The planner returns matching accessories; the stylist suggests one or two and they stand on a small oak side table beside the figure.
- Duplicates: a new piece that looks like one you own asks "Is this the same one as your …?" with "Yes, don't add it" / "No, it's another one".
- Tests: accessory types and sections (`test/unit/accessories.test.ts`).

### 7. Try-on correctness — done (not run: zero credits)
- `src/lib/tryon/judge.ts`: every part must pass on its own (type ≥70, length ≥70, colour, pattern, face, skin, body, anatomy); the average can never hide a failure. The check now also says what it saw ("seenType", "seenLength"), so the message is "Wrong length: it should be above the knee, but it came out full length, to the ankle." Unit test: shorts-as-trousers with an average of 76+ fails.
- Exact titles: "Navy athletic shorts, above the knee (bottoms)" from colour, name and a length for the type.
- Whole garments only: pieces cut from someone wearing them, partial crops and icon-only pieces are refused for try-on with a plain reason and "Replace photo".
- Each new layer is checked before the next one is built. A wrong layer stops the build and asks: "Try this layer again (1 try-on)", "Keep it and continue" or "Stop here"; stopping removes the wrong layer from the figure. No automatic retry spends a credit any more.
- Before starting, the try-ons for every new layer are counted; if there are not enough, nothing starts and the message offers the most important piece alone or waiting, with the reset time in the visitor's own time ("5:30 AM tomorrow (your time)" in India) and saved looks/ideas meanwhile. Server messages carry `resetAt`; the browser shows local time.
- The backup engine button appears only when `/api/quota` says it can run (switched on and GPU time left). Timing, match and engine sit behind "Details". Layer states say "looks right" / "not right" instead of scores.

### 6. Clothes you do not own — done (search live; "See it on me" not run: zero credits)
- `search_shops`: public Shopify `products.json` feeds, fetched with an honest client name ("ChicCompile/1.0 …"), one shop at a time with its crawl delay, cached for a day in the system temp folder (never in the repo).
- Shops were checked on 24 Dec: robots.txt (Python's parser) and the terms page. Dropped because their terms forbid automated access: Libas, Fabindia, Red Tape, House of Masaba, Campus Sutra, Powerlook, Chumbak, The Pant Project, Style Union. Kept (no objection found): Rare Rabbit, Rareism, Snitch, Bonkers Corner, Nicobar, The Label Life, Kazo, Salt Attire, Andamen, The Bear House (western, formal, men's and women's), Suta and Okhai (Indian wear), Mochi and Neeman's (shoes). Note: with a client name containing "bot", every shop answered 403 (Cloudflare challenge); no challenge was bypassed.
- Children's items, underwear, swimwear, see-through pieces, home goods and anything out of stock are removed; at most two products per shop; a named garment ("tuxedo") must be named in the title, so no bombers are offered for a tuxedo — none of these shops sells one today, and the stylist says so and offers the paste-a-link route.
- Real searches (24 Dec): black midi dress → 6 dresses from Salt Attire, Rareism, The Label Life, Bonkers Corner; white sneakers → Neeman's, Snitch, Rare Rabbit; silk saree for a wedding → Okhai, Suta, Nicobar.
- Product cards (chat and "What to buy next"): photo, name, ₹ price, shop, in stock, set size, "Open shop" and "See it on me". "See it on me" picks the first picture with no person in it, or isolates the garment from a model photo (clothes pixels only), keeps it under "Not owned: trying", and asks "Uses 1 try-on, you have N left" before anything is spent (a suit set is one picture and one try-on, and says so).
- "Not owned: trying" items have "Bought it", "Remove", "Open shop" and an honest count of outfits they make with what you own ("makes no complete outfit … not worth buying unless …").
- Product pictures are fetched on the server: https only, the shops' hosts and cdn.shopify.com only, DNS checked against private/loopback/link-local/CGNAT addresses on every redirect, 8 MB and image types only, re-encoded. Tests: `test/unit/shops.test.ts`.
- Works in text and voice; "try that on" after a list uses the best match (`try_product`).

### 8. Photographic rooms — decision made, honest result
- **Test (Atelier only):** 40 Cycles frames along the Atelier camera path (1440×900, 128 samples, OIDN denoise, AgX) took 25–72 s each on this Mac; one 256-sample frame 37 s. Scrubbing them looked smoother in stills than the live room, but a full set for every room, phone framing and three lighting modes would be thousands of frames (tens of MB of downloads and many hours of rendering), and the figure moves while the camera moves.
- **Decision: hybrid.** Live 3D (baked lightmaps, rebuilt in neutral daylight) while moving between rooms; when the camera rests in the Atelier, the room becomes a Cycles still rendered from exactly that camera, with the live figure, its contact and cast shadows and the accessory table drawn on top (`src/components/AtelierStill.tsx`). One still per lighting mode and framing: desktop 2560×1100 at 46° (screens 1.6–2.33 wide), phone 1200×1707 at 88° (screens up to 0.70 wide); 24–67 KB each (webp), fetched only when the visitor nears the Atelier, cross-faded in, mouse drift off while shown. In between those aspects the live room stays. Changing the lighting swaps the still and relights the figure together.
- Art direction: neutral daylight (no orange), one plinth on a rug, an oak-and-linen folding screen instead of a mirror (so no ghost reflection), no dress forms, no pink cloth, curtains removed (they rendered as black smudges).
- **Honest assessment:** the Atelier at rest now looks like a clean architectural render, not a photograph: walls are smooth plaster with slight mottling, the plant pot and terrazzo read as CG, and "Warm evening" is only slightly warmer than day. Other rooms remain live 3D and look like a good game render. Screenshots: `private/shots/atelier-*`, renders `private/render/still-*`.

### 9. Known problems — 1–5 and 7–9 done, 6 blocked
1. "Week planner" opens the planner (the Lookbook remembers which tab was asked for); the week now starts on the visitor's own date (it used UTC and began on 23 Dec in India).
2. "What to buy next": one idea per type and colour, at most two per type; each has "Real products" from the shops.
3. Designer versions: always safe, elevated and bold; when the closet has no dressier or bolder piece, it adds a layer or accessory, or gives a styling change plus a shop search. Unit tested.
4. The dark oval over saved looks was the "AI-generated" badge stretched top-to-bottom (it had both `top` and `bottom`); fixed. Saving the same pieces again updates the look; existing duplicates are merged once.
5. Phone Atelier panel: see section 10.
6. Turning: **blocked** — no Hugging Face runs allowed in this round, and the local FLUX turn runs only on this Mac. Every turning view is already checked before display (section 1); the limit stays ±90°.
7. The stylist gets exact counts by type (`closet_by_type`). 8. A new message cancels the one still running. 9. "Mhm", "ok", "haan" and the like get "I'm here when you're ready." with no model call and no tool.

### 10. More improvements — done
- Navigation: the logo and room dots sit on a light glass pill, readable over any room; on wide screens every room is named under its dot, on phones the room's name is in its card (a floating label hit the stylist buttons).
- Atelier panel: "Change outfit", "Save", "Hold: before" and "Ask the stylist"; lighting, turning, naming, "I wore this today", designer versions, "Back to my photo" and Details are under "More". On desktop the panel sits left of the figure; on phones it starts folded (screenshots `private/shots/atelier-*`).
- First visit: a small "Step N of 3" strip (your photo, a few clothes, first outfit) with progress and the next action; while the sample model is on, it says so.
- Empty rooms: the Lookbook with no looks offers one action, "Make your first look" (the week planner appears once there are clothes); the closet and Atelier already offer one action each.
- Waiting: a progress bar that follows the real layers (each measured at 14–18 s), shows about how long is left, never fills before the result, and says you can keep looking around (nothing blocks the house).
- Before and after: press and hold "Hold: before" to see the original photo on the figure (Enter/Space switch it for keyboards).
- Chat cards: each outfit suggestion shows the pieces' photos, and the first is marked "Best match".
- Undo: deleting a piece, a look or a memory shows "Deleted … Undo" for 10 s and puts it back exactly.
- Tone: no "GPU", "engine", "Space", "score" or "midnight UTC/Pacific" in messages people see; Details says "Made by: main service / free backup".
- Accessibility: axe-core scan (`scripts/a11y.mjs`) of all five rooms and the closet, looks, data, photo and stylist panels: 0 problems (it found landmark issues, now fixed: panel headers were counted as page banners). Focus rings, labels, keyboard and reduced motion were already in place.

### 11. Finish — done (24 Dec)
- Tested as a new visitor (fresh browser profile, `scripts/shoot-new-user.mjs`) and as an existing user (`scripts/shoot-rooms.mjs`, `shoot-wardrobe.mjs`, `shoot-looks.mjs`, `shoot-atelier.mjs`), desktop 1440×900 and phone 390×844, on the production build. Every screenshot was looked at; fixes made from them: phone intro text hidden under the stylist buttons, room names spilling out of the dot pill, phone room label hitting the stylist buttons, step number in the first-visit strip.
- Production: ready in ~0.9 s, no page errors, 60 fps in the Atelier (headless); `/dev/figure` returns 404.
- Paid path prepared, not run: `test/unit/clothsy-paid-path.test.ts` runs the real Clothsy client against a fake network and checks two uploads, exactly one start with consent, the exact title and an idempotency key, https only, and the result fetched and re-uploaded for the next layer. Clothsy credits read 5 before and after (free `GET /account`).
- `npm test` 49 passing, `tsc` clean, `next build` passing; port 3200 runs the production build with `LIMIT_TRYON_SITE=0 DISABLE_HF=1` (no try-on or Hugging Face run can start). Port 3000 untouched.
- Still weak (honest): the closet and Lookbook look warm and orange-brown with a blown-out window in the Lookbook (they were not rebaked to the Atelier's neutral standard); every room still reads as a render. Turning and the free backup are untested (no Hugging Face runs allowed). Kurtas, sarees and lehengas untested (no photos).

## Realism results (measured)
**Try-on (Clothsy)**, sample model `public/samples/sample-person.jpg` (AI-generated, Z-Image-Turbo seed 1000):
- Striped shirt alone: 16.2 s engine time, upload 0.26 s, download 0.95 s, 900×1600 output. Photoreal; face, hair, trousers and shoes kept; stripes kept; collar changed slightly.
- Jeans then shirt (layered): 17.5 s + 15.0 s. Jeans stay under the untucked shirt; identity stable.
- In the browser (real journey, 23 Dec): first image on screen **19.9 s** after pressing Try on; two layers ~43 s; reusing the same outfit later: instant, 0 credits.
- The seed-1001 sample photo is refused by Clothsy (IMAGE_REJECTED, no charge) with every garment, so it is not used.

**More people (AI-generated with FLUX.2 klein locally, `private/people/`):**
- Man, 40s, Black, average build + olive bomber: 15.6 s. Worn open over his own tee, sleeve pocket and zip kept, face and build unchanged.
- Woman, 50s, East Asian, fuller figure + striped shirt: 14.2 s. Body shape and face unchanged; the collar came out more open than the original.
- Both passed the real photo check (all nine items).

**Accuracy check (Gemini, free)**: on the fast models it takes 1.4–3.3 s (was ~30 s on gemini-3-flash-preview, which kept timing out). A correct result scores 91–95; a wrong garment scores 47 and fails. It catches clearly different people (face 0–10, marked severe) but not two near-identical faces from the same image generator. Automatic retries (which cost a credit) only for clear failures: wrong garment, colour, person, or broken anatomy.

**Turning**: Option A (single-image multi-view generation), with FLUX.2 klein 4B (Apache-2.0) image editing from the front try-on.
- Tested at ±30, ±45, ±60, ±90, 135, 180 on the layered result (`private/realism/turn/`). From −90° to +90° the person, face, hair, shirt stripes, rolled cuffs, jeans and loafers stay consistent and photoreal.
- 135° and 180° fail: the model does not produce a real back view. **Limit: ±90°**, stated in the interface.
- The model turns the person the same way every time (10 of 10 views): they end up facing the viewer's left. So only +45° and +90° are generated; −45° and −90° are those views mirrored on the device (no GPU). Asymmetric details (a breast pocket, a logo, a side parting) swap sides in the mirrored views; the interface says the far side is mirrored.
- Speed: 22–44 s per view on the M5 locally (4 steps, 576×1024). 2 views per look, so about 45–90 s for a look to turn; shown as it happens and kept per look.
- Options B (multi-view → 3D splat) and C were not pursued: there is no back view to build from, and splats from 4 generated views would blur faces.
- The free Hugging Face ZeroGPU allowance for this server's token was used up on 23 Dec. The server can run the same model locally (`TURN_ENGINE=local`), which is how it was tested.

**Decision**: try-on = Clothsy (FASHN backup); turning = Option A with klein views at +45 and +90, mirrored for −45 and −90, made only on request or when a look is saved, cached per look.

**Dress test in the app (23 Dec)**: first image 25.2 s, match 100/100; turning works with both sides (checked at full size).

## Launch (24 Dec): LAUNCH_PROMPT.md

**Live:** https://chic-compile.vercel.app (Vercel Hobby, functions in Mumbai `bom1`), code at https://github.com/deevj37378/chic-compile (public). Zero Clothsy credits spent (5 left) and no Hugging Face calls.

**Part 1, the 12 bugs (each fixed, tested in Chrome at desktop and phone size, committed):**
1. Camera: one `getUserMedia` camera for clothes, replacement photos and your photo (rear on phones, webcam on computers) with preview, retake, "Use photo" and several pieces in a row. Blocked, missing and busy cameras say so and offer "Choose photos"; the picker never opens by itself; the camera stops when the panel closes. `scripts/test-camera.mjs`: 28 checks pass, locally and live.
2. Suits: a request for a suit or tuxedo with none for sale shows a blazer and matching trousers from one shop, labelled "Blazer and trousers, not a set". T-shirts, tuxedo shirts, blazer dresses, jumpsuits and (for menswear) unstitched sets no longer count. Rare Rabbit's blazer, suit and formal-trouser collections are read. Mochi removed (its feed marks every product unavailable); empty feeds are never cached. When the budget is the reason, it says so and shows the nearest above it. "A black suit for a wedding, menswear, budget ₹10,000" now returns three pairs from ₹6,057.
3. The stylist searches in the same reply; a promised action with no tool call is held to once.
4. "Add clothes" on an empty closet opens adding directly.
5. Making the figure: real stages and download sizes, models preloaded after consent, cut-out started while the photo is checked, retry after 90 s. Clean browser 28 s locally, 34–37 s live (was 56 s), about 3 s afterwards.
6. `**bold**` shown as bold; other Markdown markers removed.
7. What to buy next: one idea per garment type, covering bottoms, shoes, a layer and something formal when they help.
8. Open wardrobe: oak back panels, soft interior light, natural oak; Closet and Lookbook given a neutral grade; the window sky is a soft daytime sky (no orange, not blown out).
9. Shadow attached to the soles (no separate patch, no hard edge).
10. Cards and chat nearly opaque; the room card is hidden while the phone chat is open.
11. Folded phone Atelier card keeps "Change outfit"; without a figure "Add your photo" always shows.
12. When try-ons are off: "Live try-ons are switched off on this site" or "Live try-ons need an access code", never "out of try-ons for today".

**Part 2:** unused files deleted (point cloud, both free-3d-test pictures, an unused LHM++ example picture; unhashed room files moved out of `public/` to `rooms/`). Title, description and social preview (the empty Atelier render). Security headers with CSP and `Permissions-Policy: camera=(self), microphone=(self), geolocation=(self)`; cut-outs and voice tested with them on, no violations. MediaPipe's usage report to Google is answered locally. `SESSION_SECRET` and `LIVE_ACCESS_CODE` generated into `.env.local`. 60 unit tests pass, `tsc` clean, `npm audit --omit=dev` 0 vulnerabilities, axe 0 problems in every room and panel, and a clean clone installs, fetches MediaPipe and builds.

**Part 3:** prompt files ignored. History checked: no key values or key-like strings in any of 662 blobs, nothing from `private/`. Backup bundle at `~/chic-compile-backup-2026-12-24.bundle`; author and committer email changed to the GitHub noreply address on all 40 commits (and in this repository's settings); the current files are identical (same tree hash). The unused example pictures were also dropped from old commits. Pushed to a public repository; GitHub shows no key, `private/` or prompt files.

**Part 4:** Vercel project `chic-compile` on the Hobby team, connected to GitHub (pushes to `main` deploy). Production-only sensitive variables: `GEMINI_API_KEY`, `CLOTHSY_API_KEY`, `HF_TOKEN`, `SESSION_SECRET`, `LIVE_ACCESS_CODE`; previews have none. `LIMIT_TRYON_VISITOR=0`, `LIMIT_TRYON_JUDGE=3`, `DISABLE_HF=1` (turning hidden). Without the code, the server refuses a try-on and the photo upload before any check (403, nothing counted, nothing sent to Clothsy); proved with a fake Clothsy (`test/unit/access-code.test.ts`). Fixed on the way: a refused try-on used to be "refunded", which would have raised the count. All route time limits are within Hobby's 300 s.

**Part 5, tested on the public URL, signed out, desktop and phone:** opens with no login; every room; sample model, photo check ("Looks good") and figure; 4 clothes photos tagged and saved (32–39 s), wardrobe and accessories; camera with a fake device plus blocked, missing and busy; stylist chat; the black suit search (all 13 shops answer from Vercel's servers, none removed; 42 s cold, then cached); What to buy next with real products; a voice session connects in 2.6 s and answers; without the code a try-on is refused with the access-code message and nothing reaches the engine; a wrong code is refused. No page errors; the only console line is the 403 for the deliberately wrong code. Vercel logs: three Gemini timeout warnings (the app falls back to another model), no errors. No key or the access code in any of the 20 files the site serves.

**Not tested live:** a real try-on (needs a credit and the code), turning and the free backup (Hugging Face off), a real microphone (voice tested with Chrome's fake microphone and typed text), offline.

## Log
- 2026-12-23 evening: CC0 room materials and models, full bake, mirrors, phone fold, docs, failure tests, limits tests. Final screenshots in private/shots/final-*.
- 2026-12-23: read code and prompt; installed `clothsy-ai@0.1.1`.
- 2026-12-23: realism tests 1 and 3; Sangeet Hall removed; Lookbook room; full app (photo, closet, try-on, checks, stylist, live voice, looks, planner, data); live voice token + WebSocket + tool call verified (setup 2.1 s, first audio 2.6 s); real journey run in Chrome; turning views made through the app.

## Blocked / needs the user
- Hugging Face: no runs allowed since 24 Dec, so turning and the FASHN backup are switched off online (`DISABLE_HF=1`).
- Durable limits need a free Upstash Redis database (a storage account: ask first). Until then limits are in memory, per server instance.
- Sign in with Hugging Face needs an OAuth app registration (ask first).
- Clothsy credits: 5 left, kept for the user and judges (live try-ons need the access code; 3 per code holder per day). Hackathon's extra 100 credits not yet arrived.
- One real try-on on the live site needs the user's permission to spend 1 credit.
