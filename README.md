# Chic Compile

A 3D home you walk through, where an AI fashion designer restyles the clothes you already own and shows them on a 3D version of you. Built for HackTheFashion Global'26 (Styling & Wardrobe track).

> Work in progress. Milestone 1 (the glide through the three rooms) is in place.

## Run it

```bash
npm install
cp .env.example .env.local   # fill in keys; demo mode needs none
npm run dev
```

Open http://localhost:3000 and scroll. Arrow keys, Page Up/Down and the dots at the bottom move one room at a time.

## Rebuild the rooms

The rooms are modelled and light-baked in Blender from a script, so they can be rebuilt at any time:

```bash
npm run rooms                      # full quality (about 15 minutes on an M5)
/Applications/Blender.app/Contents/MacOS/Blender -b -P blender/build_rooms.py -- --samples 64 --res 1024   # quick draft
```

Output goes to `public/rooms/`: one GLB per room plus a baked light map and a baked colour map (each at full size and 512 px).

## Screenshots

With the dev server running on port 3123:

```bash
node scripts/screenshots.mjs http://localhost:3123 screenshots 0,1,2,3,4
```

## Licence

Code: MIT (see `LICENSE`). Assets: see `CREDITS.md`.

## Figure pipeline (photo → figure)

`src/lib/figure/` turns a full-body photo into a figure folder in `public/figures/<id>/`. Users' try-on images will go through the same code later.

1. **Background removal**: BiRefNet on its free Hugging Face Space.
2. **Edge clean-up**: semi-transparent edge pixels take the colour of the subject next to them, so no halo from the old background is left. The image is then trimmed and measured.
3. **3D**: TripoSplat on its free Space, at its maximum of 262,144 Gaussians. The Space is given a hard-edged copy, because it composites onto black.
4. **Splat clean-up**: drop faint and dark fringe Gaussians, straighten the camera tilt, scale to the person's height, and write a compact SPZ file (about 3 MB instead of 18 MB).
5. **`figure.json`**: sizes, colour statistics, and how far the figure may turn.

```bash
node scripts/make-figure.ts photo.png my-figure            # full run (needs HF_TOKEN)
node scripts/make-figure.ts cutout.png my-figure --cutout  # input already has transparency
node scripts/make-figure.ts photo.png my-figure --from-ply raw.ply   # reuse a 3D result
```

How the figure is shown (`src/components/Figure.tsx`):
- Front views show the photo itself, with a little depth taken from its silhouette.
- She turns part of the way towards the viewer, then turns with the viewer beyond `maxTurnDeg`.
- A soft contact shadow sits under her feet, and her colour is tinted to the room's light.
- The splat is used only when a figure's manifest allows wider turns. For the sample woman, its face did not pass a close-up check, so it is not loaded.

The free Hugging Face GPU quota is small: about ten Space runs used it up for the day. The pipeline reports this as a `QuotaError`.
