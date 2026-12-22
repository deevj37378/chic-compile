# Build Chic Compile

Build a web app for HackTheFashion Global'26 (Devpost), Styling & Wardrobe track. It is a 3D home you walk through, where an AI fashion designer restyles the clothes you already own and shows them on a 3D version of you.

**Deadline: 1 January 2027, 3:30 AM IST. Aim to submit during the day on 31 December.**

## The story the app must tell

"I have nothing to wear" → the agent finds a forgotten kurta in my closet → the designer shows three versions of it on me → I see the winner in a sangeet hall while talking to a live stylist → I bought nothing.

A first-time visitor must understand this within seconds. When a decision is unclear, choose what makes this story stronger.

## Visual reference

An apartment website from an Instagram reel (instagram.com/reel/DffwH61ONlf). What it does:

1. Opens on a hero view.
2. Moves to a white, dollhouse-style 3D floor plan, seen from above at an angle with the roof off.
3. Colour and materials fade in, and the camera glides down into a room.
4. Scrolling moves the camera smoothly from room to room through the doorways.
5. A small glass card in the lower left describes each room. A thin row of dots along the bottom shows progress.
6. The rooms have warm, realistic, soft light, with large windows and a sunset sky.

Match that camera movement, calm and light quality. Do not copy its brand, text or assets.

## The three rooms

### 1. The Living Closet
- Clothes hang on rails as cut-out images on hangers with slight depth. Unworn pieces hang in a dim corner.
- Upload one photo containing several garments. Gemini finds each item and returns its box, type, colour, pattern, formality and season. Crop each into its own image, and let the user correct mistakes.
- **Rescue:** click a neglected piece and the agent builds three outfits around it, each with a one-line reason.
- **Ghost hanger:** an empty glowing hanger for the one missing piece. Lines of light connect it to each item it matches, with a count such as "unlocks 9 outfits". Calculate that count from real pairing rules. Never invent it.
- **Honest shopper:** if a suggested piece is close to something owned, say "you already own something like this" and show it.

### 2. The Atelier
- Three 3D versions of the user stand side by side: safe, elevated and bold.
- A courage dial moves between them.
- The designer explains proportion, colour and balance, with markers on the figure. It never criticises the user's body.

### 3. The Event Room
- The chosen look stands in a setting that fits the occasion. Build one excellent sangeet hall, with day and night lighting.
- The live stylist is available here and in the other rooms.

## The live stylist

This is the main thing that sets the project apart. It is not a chat box beside a 3D viewer. It sees the scene and can change it.

- Give it a snapshot of the current canvas, plus structured state: room, look, garments, camera angle, lighting, event and weather.
- Give it tools that act on the scene: `go_to_room`, `turn_figure`, `focus_on` (collar, waist, hem, shoes), `set_lighting`, `set_courage`, `swap_garment`, `show_rescue_outfits` and `compare_looks`.
- Support voice and text. Show captions for everything it says.
- Keep answers to one to three spoken sentences.
- It remembers rejections during the session and does not repeat a rejected suggestion.

## Hard constraints

- **Everything must be free.** Add no paid API, trial that needs a card, or billing. If something would cost money, stop and tell me.
- **Keys stay on the server.** Never print, log, commit or send a key to the browser.
- **Consent first.** Before any upload, the user confirms they are an adult, that it is their photo, and that it will be processed by Clothsy, Google and Hugging Face. State that Google may use free-tier content to improve its products.
- Label every generated image and figure as AI-generated. Describe looks as a visualisation, never as proof of fit.
- No images of minors. No third-party logos or copyrighted music in the app or video.
- Record the source and licence of every asset in `CREDITS.md`. Prefer CC0.

## Stack

- Next.js App Router with TypeScript, deployed to Vercel Hobby.
- Three.js with React Three Fiber, GSAP for scroll and camera timelines, and `@sparkjsdev/spark` (MIT) for Gaussian splats. Spark needs three r180 or later.
- Blender run headless from Python scripts to model the rooms, bake lighting and export compressed GLB. Keep the scripts in the repo so rooms can be rebuilt.
- `clothsy-ai`, the official TypeScript SDK, for try-on.
- Gemini for vision, planning and conversation.
- Open-Meteo for weather (no key; tested and working).
- No database. Keep closet items and looks in IndexedDB on the user's device.

Check the installed version's documentation before using a library's API. Several of these change quickly.

## Facts already checked on 22 December 2026

**Clothsy** (docs: https://clothsyai.fabricvton.com/docs/api)
- 100 credits per team, one credit per finished try-on, and failures are refunded. The key can take up to 96 hours to arrive, so it may not be here yet.
- One adult per photo and one garment per image. JPEG or PNG, up to 4 MB.
- Limit of 12 try-ons a minute. Most finish in under 30 seconds. Result links expire after 24 hours, so save the image itself.
- Send the garment's title, because it improves placement. Send `consent: true` and an idempotency key.
- **Not tested:** using one result as the person image for the next garment, to layer a top and a bottom. Test this first when the key arrives, because the outfit feature depends on it.

**Photo to 3D: TripoSplat** (Hugging Face Space `VAST-AI/TripoSplat`, MIT)
- Endpoint `/generate` with `image`, `steps` (20), `num_gaussians` (131072) and `output_format` (`ply`). It took about 20 seconds.
- The Python client stalled while downloading results. Setting `download_files=False` and fetching the returned link directly worked.
- The PLY is about 9 MB, above Vercel's 4.5 MB response limit. Have the browser fetch it directly, or compress it. Check that cross-origin access works.
- The model comes out upside down. Rotate it 180 degrees in the view plane, then confirm by eye that the face points at the camera.
- The front and sides look good. The back is poor, with clothing colour bleeding onto skin, so **limit rotation to about 75 degrees either side of the front**. See `reference/free-3d-test.png`.
- Without a login the free quota runs out after a few runs. Use `HF_TOKEN` and handle quota errors gracefully.
- TRELLIS.2 and `speridlabs/idol` were refused for asking for too much GPU time without a login.

**Gemini**
- The key in `key.txt` works with `gemini-4-hydrogen` and `gemini-helium`, both free of charge on the free tier.
- `gemini-4-live` is listed for this key, but a live session has not been tested. The free limit is 65,000 tokens a minute, so send snapshots when something changes rather than a constant stream.
- Connect the browser to the Live API with short-lived tokens created on the server.
- If live voice is unavailable, fall back to text Gemini plus the browser's own speech recognition and speech.
- Google's image generation models are not free. Do not use them.

**Garment redesign** (cropping a jacket, changing sleeves) with a free image editor is untested. Treat it as optional and leave it until last.

## Files already here

- `key.txt`: the Gemini key. It is ignored by git. Copy it into `.env.local` as `GEMINI_API_KEY` without displaying it.
- `hf.txt`: the Hugging Face token, checked and valid. The file has extra text before the token, so copy only the part starting with `hf_` into `.env.local` as `HF_TOKEN`, without displaying it. It is ignored by git.
- `reference/sample-person.jpg` and `sample-person.ply`: an AI-generated sample person from the LHM++ repository and its 3D version. Use them until real looks exist.
- `reference/free-3d-test.png`: the 3D test from five angles.

Also create `.env.example` with empty values for `GEMINI_API_KEY`, `CLOTHSY_API_KEY`, `HF_TOKEN` and `LIVE_ACCESS_CODE`.

## Demo mode and live mode

- **Demo mode is the default.** It ships with a prepared closet and pre-made looks, needs no keys or upload, and spends no credits. It must never break.
- **Live mode** runs the real pipeline on the user's own photo. Protect it with `LIVE_ACCESS_CODE` and a server-side limit so visitors cannot use up the credits. Judges will be given the code.
- While a new look is being made, show the flat try-on image as soon as it is ready, then change to the 3D figure.
- Until the Clothsy key arrives, use a clearly labelled mock. Never present mock output as a real try-on.

## Order of work

After each milestone, run the app, check it in a browser at desktop and mobile sizes, fix what is wrong, commit, and show me a screenshot. Then stop for my feedback.

1. **Glide (22–24 Dec).** Floor plan, three rooms with baked light, scroll camera, room cards, progress dots, and the sample figure standing in the Atelier. This decides whether the project looks special, so spend the effort here.
2. **Stylist (25–26 Dec).** Conversation, scene awareness and all scene tools, then voice.
3. **Closet (26–27 Dec).** Multi-item upload, rescue outfits, ghost hanger and honest shopper.
4. **Real looks (27–28 Dec).** Clothsy, layering, automatic checking of each result, conversion to 3D, and the three Atelier versions. Budget: at most 60 credits for building, 20 for the final demo looks and 20 kept for judges.
5. **Polish and ship (29–30 Dec).** Loading, errors, accessibility, performance, deployment, README and submission text.

If time runs short, cut in this order: garment redesign, honest shopper, day and night lighting, live mode for visitors. Do not cut the glide, the stylist's control of the scene, or real Clothsy results.

## Quality bar

- About 60 frames a second on an Apple M5 laptop, and usable on a recent phone. Load each room only when needed.
- Works with a keyboard, respects reduced motion, and has readable contrast.
- No generic template look: no purple gradients, no stock dashboard layout.
- Every number shown to the user is calculated from real data.
- Test the logic that matters: outfit pairing, unlock counts, credit limits and tool calls.

## Submission checklist

- Repository with setup instructions and a licence, or private and shared with hackthefashion@fabricvton.com.
- English description covering features, track and value, and explaining how Clothsy is used.
- Screenshots, and a public 1–3 minute YouTube video showing the app running and how the Clothsy API is used.
- A working link, plus the live access code for judges.

## Start here

1. Read this file and look at everything in `reference/`.
2. Check the tools: Node, Blender at `/Applications/Blender.app/Contents/MacOS/Blender`, and `vercel whoami`. If something is missing, tell me the exact step and continue with work that does not need it.
3. Set up the project and git, and confirm `key.txt` and `.env.local` are ignored **before the first commit**.
4. Build milestone 1.

Ask me before creating accounts, publishing anything, spending more than 5 Clothsy credits at once, or making the repository public.
