# PROGRESS

Source of truth: `FINAL_BUILD_PROMPT.md`. Status: `[x]` done and verified, `[~]` partly done, `[ ]` not started, `[B]` blocked (reason given).
Deadline 1 Jan 2027 03:30 IST. Dev server port **3200** (never 3000).

## 0. Risky parts first
- [ ] Realism test 1: one full outfit (bottom, then top) on one person through Clothsy. Images saved in `private/realism/`.
- [ ] Realism test 2: one-piece (dress) in one step.
- [ ] Realism test 3: turning that person (A turntable / B multi-view splat / C hybrid). Comparison images saved.
- [ ] Decision recorded below with reasons.

## 1. Cleanup
- [ ] Sangeet Hall removed: room, GLB, textures, Blender code, text, nav, tests, screenshots, README, credits
- [ ] Clay sample garments removed from rail, dim rail, folded stacks
- [ ] BUILD_PROMPT.md deleted
- [ ] Lookbook room replaces hall (scroll stop 4)

## 2. User photo (section 5)
- [ ] File picker, drag and drop, phone camera with timer and body outline
- [ ] Photo checks: one person, full body with feet, facing camera, sharp, lit, arms away; exact fix instructions
- [ ] Adult + own-photo confirmation; refuse apparent child
- [ ] Data-flow notice (Clothsy, Google, Hugging Face as actually used; Google free-tier training)
- [ ] Strip metadata, fix rotation, keep original on device
- [ ] Several photos, choose one
- [ ] Sample AI-generated woman, clearly labelled, same pipeline

## 3. Try-on (section 6)
- [ ] One server interface for engines
- [ ] Clothsy engine (SDK, upload in advance, resize, poll 2 s, idempotency, all error codes)
- [ ] FASHN VTON 1.5 backup via HF Space (+ licence check of human parser)
- [ ] Result bytes stored as downloaded; separate display copy
- [ ] Outfits layered bottom → top → outer, from original photo; steps cached and reused
- [ ] Type support matrix tested (shirt, trousers, skirt, dress, jacket, kurta, saree, lehenga)
- [ ] Shoes/bags/jewellery shown beside figure, not pretended worn
- [ ] Automatic check (face, skin, hair, body, garment type/colour/pattern/length/logo, limbs/hands); retry once; tell user
- [ ] Timing + accuracy measured on every try-on and shown
- [ ] Result shown the moment it arrives, marked "checking"

## 4. Turning (section 6)
- [ ] Drag, swipe, arrow keys; stylist tool `turn_figure`
- [ ] Front = full-quality try-on photo
- [ ] Honest angle limit
- [ ] Figure in room: scale, light, contact shadow touching both shoes, mirror reflection
- [ ] Cache by hash; only on request or save; real wait shown; jobs survive room change and refresh
- [ ] Sign in with Hugging Face investigated

## 5. Stylist + planning agent (section 8)
- [ ] Agent loop: understand → tools → code combos → model ranks → validate → ≤3 outfits → try on best → judge → learn
- [ ] Progress in plain words, cancel
- [ ] Week plan and trip packing without unwanted repeats
- [ ] Designer: safe / elevated / bold versions with explanations

## 6. Live conversation
- [ ] Gemini Live over WebSocket with ephemeral token from server
- [ ] Voice + text in every room, captions, interruption
- [ ] Snapshot + exact scene state on change
- [ ] Tools: go_to_room, turn_figure, focus_on, set_lighting, find_garments, plan_outfits, try_on, swap_garment, compare_looks, save_look, plan_day, mark_worn, get_weather, remember_preference
- [ ] Pointers on the figure
- [ ] Reconnect with summary; text works if mic refused / voice fails
- [ ] Hindi / Hinglish replies
- [ ] Asks before deleting or using last try-on

## 7. Closet (section 7)
- [ ] Crop quality score; bad crops unticked by default with "take a separate photo"
- [ ] Parallel tagging and cut-outs, streamed, measured
- [ ] Full attributes editable (fabric, warmth, brand, price, purchase date)
- [ ] Duplicate detection
- [ ] Search, filter, availability (laundry, repair, unavailable)
- [ ] I wore this; cost per wear; not worn for 90 days (from records only)
- [ ] Rescue: three outfits around a neglected garment
- [ ] Try before you buy (product photo / screenshot), similar-owned warning
- [ ] What to buy next: computed outfit count, shopping search link, no invented products

## 8. Looks, planning, memory (section 9)
- [ ] Save, name, compare (≤3), favourite, delete looks
- [ ] Week planner with Open-Meteo weather (typed city or permitted location)
- [ ] Download look image with AI label
- [ ] Style memory readable, editable, erasable
- [ ] Export, import, delete everything

## 9. Rooms (section 4)
- [ ] Closet: rails grouped by type, dim corner for unworn, click → details + Style this
- [ ] Atelier: life-size user, styling, turning, comparing
- [ ] Lookbook: framed looks, week planner wall, click → back on figure
- [ ] Realism pass: CC0 models/materials/HDRI from Poly Haven, credited
- [ ] Mirrors reflect room and figure
- [ ] Lighting modes: daylight, warm evening, office

## 10. Production
- [ ] Durable per-visitor and daily limits (needs storage account: ask first)
- [ ] LIVE_ACCESS_CODE reserve for judges; honest remaining count
- [ ] Server validation: types, sizes, unsafe URLs, prompt injection in photos
- [ ] No user photos kept or logged on server
- [ ] Phone UX; 60 fps on M5; first view < 3 s (measured)
- [ ] Accessibility: keyboard, labels, contrast, reduced motion
- [ ] Empty / loading / error / offline / out-of-quota states
- [ ] Onboarding to first outfit
- [ ] Privacy page
- [ ] Vercel Hobby ready (no deploy without asking)

## 11. Testing and docs
- [ ] Full journey in real browser, desktop + phone
- [ ] Three different people, ≥12 garments
- [ ] Ten agent requests (impossible, wrong city, empty closet, laundry item)
- [ ] Voice tests (recorded audio, interruption, refused mic, dropped connection)
- [ ] Failure tests (bad files, offline, expired links, no credits, no GPU quota, refresh mid-job)
- [ ] Automated tests: outfit rules, purchase counts, wear stats, limits, caching, agent tools
- [ ] Leftover search: sangeet, mock, demo, placeholder, TODO, coming soon
- [ ] README, CREDITS.md, .env.example, Devpost description, video script

## Log
- 2026-12-23: read code and prompt; installed `clothsy-ai@0.1.1`.

## Blocked / needs the user
(none yet)
