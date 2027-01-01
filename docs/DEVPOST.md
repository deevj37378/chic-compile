# Chic Compile — Devpost submission

**Track:** Styling & Wardrobe

**Try it:** https://chic-compile.vercel.app · **Code:** https://github.com/deevj37378/chic-compile

## Tagline
Your own clothes, styled by an AI team and shown on you, in a 3D home you can walk through.

## Inspiration
Most of us wear a small part of what we own, and the rest waits for "the right occasion". Styling apps show clothes on models who are not you, or ask you to imagine. We wanted the opposite: start from a real need ("job interview Friday, it might rain"), use only what you already own, and show the answer on your own body, honestly labelled as a visualisation.

## What it does
- **Your photo**, checked for what makes a good try-on (one person, whole body with feet, facing the camera, sharp, lit, arms away), with exact fixes. Taken with a picker, drag and drop, or the camera (webcam or phone) with a timer and an outline. An AI-generated sample model is there for anyone who would rather not use their own.
- **Your clothes**, photographed one after another with the camera or chosen several at once: each piece is found, tagged (type, colour, pattern, fabric, warmth, formality) and cut out on the device, streaming in as it finishes. Availability (laundry, repair, lent), wear records, cost per wear, duplicates and "not worn in 90 days" come from your own records only.
- **A stylist you can talk to**, by text or voice, in English, Hindi or Hinglish. It reads the forecast, searches your closet, builds outfits in code, ranks them, explains them in one or two sentences, and puts the best one on you. It plans a week without repeats, packs for a trip, rescues a neglected piece with three outfits, offers safe / elevated / bold versions, and says what to buy next as a count of new outfits it would create, one idea per kind of garment, each with real in-stock products from listed Indian shops. Ask for something you don't own and it searches the shops in the same reply; with no suit for sale it offers a blazer and matching trousers, labelled as not a set.
- **The Atelier**: you stand life-size on a plinth wearing the outfit, layered bottom → top → outer by a real try-on engine. The first layer appears as soon as it exists, marked "checking", while an automatic check scores face, skin, hair, body, garment type, colour, pattern, length and details, and stops to ask you when a layer is wrong (nothing is retried without asking). Turning views (±90°) are built but switched off on the public site while Hugging Face GPU runs are paused.
- **The Lookbook**: saved looks hang in frames; the week board shows what you planned, with the forecast.

## Numbers (measured, real services)
- First new image on screen: **7.2 s** median, 6.5–8.6 s over five outfits (1 Jan, production build on a laptop, photo and clothes uploaded as they are picked).
- Three-piece outfit, made and checked: **29.7 s** and **38.3 s**.
- Right first time: **7 of 9** measured garments. Both failures were the same dress, made as a tunic over trousers. We fixed how dresses are described, and it has come out right since (5 of 5).
- On the live site on 24 Dec, before this work: 35.0 s (the uncut run in the video).
- Same look again: **instant, no credit** (every step is cached).
- Accuracy check: **1.4–3.3 s** per layer. Correct results score 91–100; a wrong garment scores 47 and fails; a different person scores 0–10 on the face.
- Live voice: session ready **2.1 s**, first audio **2.6 s**.
- Tagging and cut-outs: first piece **5.9 s**, six pieces **32 s**.

## How we built it
Next.js 16, React 19, three.js with React Three Fiber, GSAP for the scroll camera. The rooms are modelled and light-baked in Blender from a script, with CC0 Poly Haven scans and models. Try-on runs through one server interface with Clothsy as the main engine and FASHN VTON 1.5 as the backup. Turning views come from FLUX.2 [klein] 4B image editing, two views per look with the far side mirrored. The stylist is a tool-using planning loop on Gemini; voice uses the Gemini Live API with short-lived tokens. Clothes are cut out in the browser with BiRefNet-lite on WebGPU. Weather is Open-Meteo. Everything personal stays in the browser's IndexedDB, with export, import and delete-everything.

## Challenges
- **Speed vs honesty.** We show the try-on the moment it exists, marked "checking". When the check finds a clear failure the build stops and asks; a retry is never spent without a yes.
- **Turning.** We tested views from −90° to 180°. Beyond 90° the model never produced a true back view, so the figure turns ±90° and says so. The model always turns the same way, so the far side is the near side mirrored, which we disclose.
- **Free tiers.** Every service is free. When one runs out, the app says so plainly, keeps your work, and offers a retry; it never fills the gap with a made-up result. Try-on credits are scarce, so on the public site live try-ons need an access code (judges have one).

## What's next
Durable shared limits for a public launch, sign in with Hugging Face so visitors can spend their own free GPU allowance on turning, and a true back view once an open model can make one reliably.

## Built with
nextjs, react, typescript, three.js, react-three-fiber, gsap, blender, clothsy, fashn-vton, flux2-klein, gemini, gemini-live, open-meteo, birefnet, transformers.js, indexeddb
