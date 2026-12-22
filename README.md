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
