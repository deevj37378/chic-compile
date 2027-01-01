# Credits and licences

Every asset, model, service and library Chic Compile uses, with its source and licence.

## 3D rooms

| Asset | Source | Licence |
| --- | --- | --- |
| Closet, Atelier, Lookbook, ground (`public/rooms/*`) | Modelled, lit and baked for this project by `blender/build_rooms.py` | CC0 (this project) |
| Wall plaster, oak floor, herringbone parquet, linen rugs | Poly Haven textures `painted_plaster_wall`, `oak_wood_planks`, `herringbone_parquet`, `rough_linen` (1k), fetched by `blender/fetch_polyhaven.py`, baked into the room textures | [CC0](https://polyhaven.com/license) |
| Armchair in the Atelier | Poly Haven model `modern_arm_chair_01`, baked into the room | CC0 |
| Potted plants (`public/models/potted_plant_01`, `potted_plant_02`) | Poly Haven models, shown live (their shadows are baked) | CC0 |

## People

| Asset | Source | Licence |
| --- | --- | --- |
| Sample model (`public/samples/sample-person.jpg`) | AI-generated with **Z-Image-Turbo** (Tongyi-MAI) on its free Hugging Face Space, seed 1000. Prompt in `pipeline/generate_person.py`. Not a real person; always labelled "Sample model (AI-generated)". | Model: Apache-2.0, no restriction on generated images |
| Opening-screen try-on (`public/showcase`) | The sample model wearing three CC0 clothes photos, made with Clothsy AI through this app on 1 Jan 2027 (`scripts/measure-tryons.mjs`). Always labelled as AI-generated. | AI-generated |
| Test people (not shipped, kept in the git-ignored `private/`) | AI-generated with **FLUX.2 [klein] 4B** run locally through mflux | Apache-2.0 |

## Try-on, turning and the AI team

| Part | Source | Licence / terms |
| --- | --- | --- |
| Virtual try-on (main engine) | **Clothsy** API through the official `clothsy-ai` SDK, called from the server only | Clothsy API terms; SDK MIT |
| Virtual try-on (backup) | **FASHN VTON v1.5** on its free Hugging Face Space (`fashn-ai/fashn-vton-1.5`) | Space terms; see the model card |
| Turning views | **FLUX.2 [klein] 4B** (Black Forest Labs) image editing, on its free Space (`black-forest-labs/FLUX.2-klein-4B`) or locally through **mflux** | Model Apache-2.0; mflux MIT |
| Tagging, photo checks, try-on accuracy checks, the stylist agent | Google **Gemini API**, free tier, server only | Google API terms. Free-tier prompts may be used by Google to improve its products; the privacy page says so |
| Live voice | Google **Gemini Live API** over WebSocket with short-lived tokens | Google API terms |
| Weather | **Open-Meteo** forecast and geocoding APIs, no key | Data CC BY 4.0, credited in the app |
| Background removal in the browser | **BiRefNet-lite** (ZhengPeng7), WebGPU build `wonfy/BiRefNet_lite-ONNX-webgpu`, run with transformers.js | MIT |

## Garment and test photos (not shipped in the app)

| File | Source | Licence |
| --- | --- | --- |
| `private/clothes/*.jpg` (used in testing) | [clothing-dataset-small](https://github.com/alexeygrigorev/clothing-dataset-small) | CC0 1.0 |
| `test/fixtures/clothes/outfit.jpg` | [File:Outfit (Unsplash).jpg](https://commons.wikimedia.org/wiki/File:Outfit_(Unsplash).jpg), Wikimedia Commons | CC0 |
| `test/fixtures/clothes/jeff-sheldon-2014-11-18.jpg` | [Wikimedia Commons](https://commons.wikimedia.org/wiki/File:Jeff_Sheldon_2014-11-18_(Unsplash_Lj1S1_KD61k).jpg) | CC0 |
| `test/fixtures/clothes/clothes-hangers-on-railing.jpg` | [Wikimedia Commons](https://commons.wikimedia.org/wiki/File:Clothes_hangers_on_railing_(Unsplash).jpg) | CC0 |
| `test/fixtures/clothes/dry-cleaned-clothes.jpg` | [Wikimedia Commons](https://commons.wikimedia.org/wiki/File:Dry_cleaned_clothes_(Unsplash).jpg) | CC0 |
| `test/fixtures/clothes/jumper-sweater.jpg` | [Wikimedia Commons](https://commons.wikimedia.org/wiki/File:Jumper_sweater.jpg) | Public domain |

## Fonts

| Font | Source | Licence |
| --- | --- | --- |
| Instrument Serif | Google Fonts (self-hosted by `next/font`) | SIL Open Font License 1.1 |
| Manrope | Google Fonts (self-hosted by `next/font`) | SIL Open Font License 1.1 |

## Libraries

| Library | Licence |
| --- | --- |
| Next.js, React | MIT |
| three.js, @react-three/fiber | MIT |
| GSAP (with ScrollTrigger) | GSAP Standard "No Charge" License |
| clothsy-ai | MIT |
| @gradio/client | ISC |
| sharp | Apache-2.0 |
| @huggingface/transformers | Apache-2.0 |
| server-only | MIT |
| Playwright (tests and screenshots, dev only) | Apache-2.0 |

## Tools

- Blender 5.3 (GPL; its output files are not covered by the GPL).
- mflux (MIT), for local turning views and test people.

## Figure cut-out
- MediaPipe Tasks Vision 1.3.0, multiclass selfie segmenter and pose landmarker (full) — Google, Apache-2.0. Self-hosted from `public/mediapipe` (downloaded by `scripts/fetch-mediapipe.mjs`).
- Photo-guide examples (`public/guide/`) are AI-generated people made locally with FLUX.2 klein 4B (Apache-2.0); not real people.
