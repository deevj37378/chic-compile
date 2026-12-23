"""Generate the sample person with Z-Image-Turbo (Apache-2.0) on its free Hugging Face Space.

    .venv/bin/python pipeline/generate_person.py --n 4 --out pipeline/work/gen
"""
import argparse
import json
from pathlib import Path

from hf import call, fetch

SPACE = "Tongyi-MAI/Z-Image-Turbo"

PROMPT = (
    "Full-length fashion photograph of a 29-year-old South Asian woman standing upright, facing the camera "
    "straight on, relaxed natural pose, arms hanging loosely at her sides slightly away from the body, feet "
    "hip-width apart, gentle closed-mouth smile, looking into the lens. She wears a fitted plain ivory ribbed "
    "knit top with short sleeves, high-waisted wide-leg trousers in warm taupe, and simple tan leather loafers. "
    "Shoulder-length dark brown hair, natural makeup, detailed realistic face, natural skin texture with pores. "
    "Entire body in frame from top of head to shoes with space above and below, centred. Plain seamless warm "
    "light-grey studio backdrop, soft warm diffused light from the front left, subtle soft shadow. Shot on a "
    "full-frame camera, 85mm lens, f/8, sharp focus, photorealistic, high detail. No text, no logo."
)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--n", type=int, default=4)
    ap.add_argument("--seed", type=int, default=1000)
    ap.add_argument("--steps", type=float, default=9)
    ap.add_argument("--out", default="pipeline/work/gen")
    a = ap.parse_args()
    out = Path(a.out)
    out.mkdir(parents=True, exist_ok=True)
    log = []
    for i in range(a.n):
        seed = a.seed + i
        res = call(SPACE, PROMPT, "1152x2048 ( 9:16 )", seed, a.steps, 3.0, False, [], api_name="/generate")
        gallery = res[0]
        item = gallery[0]["image"] if isinstance(gallery[0], dict) and "image" in gallery[0] else gallery[0]
        dest = fetch(item, out / f"person_{seed}.png")
        print("saved", dest)
        log.append({"seed": seed, "file": dest.name})
    (out / "generation.json").write_text(json.dumps({"space": SPACE, "model": "Tongyi-MAI/Z-Image-Turbo", "license": "Apache-2.0", "prompt": PROMPT, "steps": a.steps, "resolution": "1152x2048", "images": log}, indent=2))


if __name__ == "__main__":
    main()
