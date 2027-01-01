# Chic Compile

A photorealistic 3D home with three rooms (the Closet, the Atelier and the Lookbook) where an AI stylist plans outfits from the clothes you own and shows them on **you**: your own photo, dressed by a real virtual try-on engine, standing life-size in the Atelier, turning on request. Built for HackTheFashion Global'26 (Styling & Wardrobe track).

![The Atelier, one of the three rooms](docs/atelier.jpg)

**Live:** https://chic-compile.vercel.app · live try-ons need the judges' access code; everything else is open.

Every result is real: a new visitor starts with an empty closet, nothing is mocked, and when a free service is out of quota the app says so and keeps your work.

## The journey

1. **Your photo.** Pick a photo, drop one, or use the camera (webcam on a computer, front or rear camera on a phone) with a timer and a body outline, or use the AI-generated sample model. The photo is checked (one person, whole body, feet, facing the camera, sharp, lit, arms away) and you are told exactly what to fix. It is turned upright, resized and stripped of metadata on your device.
2. **Your clothes.** Photograph clothes with the camera one after another, or choose several photos at once. Each piece is found, tagged (type, colour, pattern, fabric, warmth, formality) and cut out on your device, with the results streaming in as they finish.
3. **A real need.** Tell the stylist, by text or voice: "Job interview Friday in Mumbai, it might rain." It checks the forecast and your closet, builds outfits in code, ranks them, explains them, and puts the best one on you.
4. **The Atelier.** You stand on the plinth wearing the outfit, layered bottom → top → outer. The first layer appears as soon as it exists, marked "checking", while an automatic check compares face, skin, hair, body, garment type, colour, pattern, length and details. A wrong layer stops the build and asks you what to do; nothing is retried without asking. "Less formal" or "try the blue shirt" changes it.
5. **Turning.** Ask it to turn and two side views are made; the far side is their mirror image. Drag, swipe or use the arrow keys, up to ±90°. Turning runs on Hugging Face GPUs and is switched off on the public site for now.
6. **Keep it.** Save looks (they hang in frames in the Lookbook), plan days on the week board with the forecast, mark what you wore, see cost per wear and what has not been worn in 90 days, and find out what to buy next, counted in new outfits, with real in-stock products from listed Indian shops. Ask for something you don't own ("a black suit for a wedding, budget ₹10,000") and it searches the shops in the same reply; when no suit is for sale it offers a blazer and matching trousers, labelled as not a set.

## Measured (real services; try-ons on 1 Jan 2027, the rest 23–24 Dec 2026)

| What | Result |
| --- | --- |
| Try-on, one garment (Clothsy) | median 7.2 s, range 6.5–8.6 s (9 try-ons of the sample model, 7 garments). On 23 Dec: 14.2–17.6 s |
| First new image on screen in the app | median 7.2 s, range 6.5–8.6 s (5 outfits), with the photo and clothes uploaded as they are picked |
| Three-piece outfit, made and checked | 29.7 s and 38.3 s |
| Right first time | 7 of 9. Both failures were the same dress, made as a tunic over the trousers; the title now states its length, and it has come out right since (5 of 5) |
| The same outfit again | instant, 0 credits (every step is cached on the device) |
| Accuracy check (Gemini, free) | 1.4–3.3 s per layer; correct results 91–100/100; a wrong garment scores 47 and fails; a different person scores face 0–10 and is retried |
| Turning view (FLUX.2 klein 4B) | 22–44 s per view, 2 views per look |
| Live voice | session ready in 2.1 s, first spoken audio 2.6 s |
| Clothes tagging + cut-outs, 6 photos | first piece 5.9 s, all six 32 s (desktop) |
| Your figure, clean browser (24 Dec) | 28 s including the first-time 149 MB model download; about 3 s afterwards |
| Shop search, black suit (24 Dec) | 20 s with fresh feeds, then from cache |

The 1 Jan try-ons ran through a production build on a laptop with `scripts/measure-tryons.mjs`; the public site adds its own network time (35.0 s on 24 Dec, before this work). Every try-on shows its own numbers in the Atelier: time to the first new image, time to the final look, the match score and the engine.

Honest limits: the try-on and the turning views are AI-generated visualisations, not proof of fit. Turning stops at ±90° because the model does not make a reliable back view. In the mirrored side, details on one side of an outfit (a breast pocket, a logo, a side parting) swap sides.

## Run it

```bash
npm install
cp .env.example .env.local   # add your keys
npm run dev                   # http://localhost:3200
```

Keys (all free tiers): `GEMINI_API_KEY`, `CLOTHSY_API_KEY`, `HF_TOKEN`, plus `SESSION_SECRET` and `LIVE_ACCESS_CODE`. See `.env.example` for limits and options. Keys stay on the server.

On the public site, `LIMIT_TRYON_VISITOR=0` means live try-ons need the access code (without a shared store, per-visitor counts would not hold across server instances), and `DISABLE_HF=1` hides turning and the free backup.

To make turning views on a Mac without the Hugging Face Space, install mflux and set `TURN_ENGINE=local` and `TURN_MFLUX_BIN`.

## Tests

```bash
npm test                                             # 56 unit tests: outfit rules, shops, limits, safety, paid path (fake network)
node scripts/test-camera.mjs http://localhost:3200 desktop          # camera with a fake device, blocked/missing/busy
node scripts/test-stylist-shop.mjs http://localhost:3200            # stylist searches the shops in one reply
node scripts/e2e-journey.mjs http://localhost:3200 desktop setup     # photo, clothes, rooms (no credits)
PICK=jeans,shirt node scripts/e2e-journey.mjs http://localhost:3200 desktop tryon   # spends try-ons
node scripts/e2e-journey.mjs http://localhost:3200 desktop turn
ASKS="Plan my week|What should I buy next?" node scripts/e2e-journey.mjs http://localhost:3200 desktop stylist
```

Screenshots go to `private/shots/` (git-ignored, since they can show people's photos).

## Rebuild the rooms

```bash
python3 blender/fetch_polyhaven.py   # CC0 textures and models
npm run rooms                        # bake at full quality (about 10 minutes on an M5)
```

Output goes to `rooms/`: one GLB per room, a baked light map and colour map, and `props.json` for the live plants. `scripts/rooms-manifest.mjs` then publishes content-hashed copies in `public/rooms/h/` with `public/rooms/manifest.json`.

## How it is built

- **Next.js 16** (App Router) with **three.js** and **@react-three/fiber**; the camera follows the scroll with GSAP.
- **Try-on**: one server interface with two engines, Clothsy (main) and FASHN VTON 1.5 (backup). Photos are uploaded ahead of time and reused for 24 hours; results are polled every 1.2–3 s; each layer is cached by its inputs.
- **Stylist**: a planning loop on Gemini with real tools (weather, closet search, outfit building in code, try-on, planner, memory). Voice uses the Gemini Live API over WebSocket with short-lived tokens.
- **Your data** stays in your browser (IndexedDB): photos, closet, looks, plans and memory. Export, import and delete it all in one click. The server keeps nothing.
- **Limits** per visitor, per IP and per day protect the free credits; set Upstash Redis variables to make them survive restarts and hold across server instances.
- **Camera**: one `getUserMedia` camera for every photo button, with retake, several pieces in a row, and a plain message (and "Choose photos") when the camera is blocked, missing or busy.

## Licence

Code: MIT (see `LICENSE`). Assets and models: see `CREDITS.md`.
