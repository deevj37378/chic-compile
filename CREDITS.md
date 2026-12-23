# Credits and licences

Every asset and library used by Chic Compile, with its source and licence.

## 3D rooms

| Asset | Source | Licence |
| --- | --- | --- |
| Living Closet, Atelier, Sangeet Hall, ground (`public/rooms/*`) | Modelled, lit and baked for this project by `blender/build_rooms.py` (procedural geometry and materials, no imported models or textures) | CC0 (this project) |

## People

| Asset | Source | Licence |
| --- | --- | --- |
| Sample woman (`public/figures/sample-woman/photo.webp`) | AI-generated with **Z-Image-Turbo** (Tongyi-MAI) on its free Hugging Face Space (`Tongyi-MAI/Z-Image-Turbo`), seed 1001, 1152×2048. Prompt in `pipeline/generate_person.py`. Not a real person; shown with an AI-generated label. | Model: Apache-2.0, which places no restriction on using the images it generates |
| Background removal for the sample woman | **BiRefNet** (`ZhengPeng7/BiRefNet`, HR-matting weights) on its free Hugging Face Space | MIT |
| 3D version (`public/figures/sample-woman/figure.spz`) | **TripoSplat** (`VAST-AI/TripoSplat`) on its free Hugging Face Space, then cleaned, straightened and written as SPZ by `src/lib/figure/splat.ts` | MIT; derived from the Apache-2.0 image above |
| `reference/sample-person.*` | Sample person from the LHM++ repository, used only during milestone 1. No longer shipped in the app. | Not redistributed |

## Closet tagging and cut-outs

| Part | Source | Licence |
| --- | --- | --- |
| Garment detection and tags | Google Gemini API (`gemini-4-hydrogen`, falling back to `gemini-helium`), free tier, called from the server only | Google API terms. Photos are sent only after the visitor agrees |
| Background removal in the browser | **BiRefNet-lite** (ZhengPeng7), WebGPU build `wonfy/BiRefNet_lite-ONNX-webgpu` (graph rewritten, weights unchanged), run with transformers.js | MIT |

## Test photos (not shipped in the app)

| File | Source | Licence |
| --- | --- | --- |
| `test/fixtures/clothes/outfit.jpg` | [File:Outfit (Unsplash).jpg](https://commons.wikimedia.org/wiki/File:Outfit_(Unsplash).jpg) on Wikimedia Commons (from Unsplash) | CC0 |
| `test/fixtures/clothes/jeff-sheldon-2014-11-18.jpg` | [File:Jeff Sheldon 2014-11-18 (Unsplash Lj1S1 KD61k).jpg](https://commons.wikimedia.org/wiki/File:Jeff_Sheldon_2014-11-18_(Unsplash_Lj1S1_KD61k).jpg) on Wikimedia Commons (from Unsplash) | CC0 |
| `test/fixtures/clothes/clothes-hangers-on-railing.jpg` | [File:Clothes hangers on railing (Unsplash).jpg](https://commons.wikimedia.org/wiki/File:Clothes_hangers_on_railing_(Unsplash).jpg) on Wikimedia Commons (from Unsplash) | CC0 |
| `test/fixtures/clothes/dry-cleaned-clothes.jpg` | [File:Dry cleaned clothes (Unsplash).jpg](https://commons.wikimedia.org/wiki/File:Dry_cleaned_clothes_(Unsplash).jpg) on Wikimedia Commons (from Unsplash) | CC0 |
| `test/fixtures/clothes/jumper-sweater.jpg` | [File:Jumper sweater.jpg](https://commons.wikimedia.org/wiki/File:Jumper_sweater.jpg) on Wikimedia Commons | Public domain |
| `hangers-in-a-clothes-store-full.jpg` (50-megapixel test, not committed) | [File:Hangers in a clothes store (Unsplash).jpg](https://commons.wikimedia.org/wiki/File:Hangers_in_a_clothes_store_(Unsplash).jpg) | CC0 |

## Fonts

| Font | Source | Licence |
| --- | --- | --- |
| Instrument Serif | Google Fonts (self-hosted by `next/font`) | SIL Open Font License 1.1 |
| Manrope | Google Fonts (self-hosted by `next/font`) | SIL Open Font License 1.1 |

## Libraries

| Library | Licence |
| --- | --- |
| Next.js, React | MIT |
| three.js | MIT |
| @react-three/fiber | MIT |
| @sparkjsdev/spark | MIT |
| GSAP (with ScrollTrigger) | GSAP Standard "No Charge" License (https://gsap.com/standard-license) |
| Playwright (screenshots, dev only) | Apache-2.0 |
| @gradio/client (calls the free Hugging Face Spaces) | ISC |
| sharp (image processing in the figure pipeline) | Apache-2.0 |
| @huggingface/transformers (transformers.js, runs the cut-out model in the browser) | Apache-2.0 |
| server-only | MIT |
| SPZ file format (Niantic, written by our own encoder) | MIT |

## Tools

- Blender 5.3 (GPL; the output files are not covered by the GPL).
