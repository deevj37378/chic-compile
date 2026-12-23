"""Download the CC0 Poly Haven assets the rooms use (textures at 1k, models as glTF 1k).
   python3 blender/fetch_polyhaven.py            # idempotent; files land in blender/assets/polyhaven
Licence: CC0 1.0 (https://polyhaven.com/license). Credited in CREDITS.md."""
import json, os, urllib.request

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "assets", "polyhaven")
TEXTURES = ["painted_plaster_wall", "oak_wood_planks", "herringbone_parquet", "rough_linen"]
MODELS = ["potted_plant_01", "potted_plant_02", "modern_arm_chair_01"]
UA = {"User-Agent": "asset-fetch"}


def get(url):
    return urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=60).read()


def save(url, path):
    if os.path.exists(path):
        return
    os.makedirs(os.path.dirname(path), exist_ok=True)
    data = get(url)
    with open(path, "wb") as f:
        f.write(data)
    print("saved", os.path.relpath(path, ROOT), len(data) // 1024, "KB")


for a in TEXTURES:
    files = json.loads(get(f"https://api.polyhaven.com/files/{a}"))
    for kind, out in [("Diffuse", "diff"), ("Rough", "rough"), ("nor_gl", "nor")]:
        save(files[kind]["1k"]["jpg"]["url"], os.path.join(ROOT, a, f"{out}.jpg"))

for a in MODELS:
    g = json.loads(get(f"https://api.polyhaven.com/files/{a}"))["gltf"]["1k"]["gltf"]
    save(g["url"], os.path.join(ROOT, a, os.path.basename(g["url"])))
    for rel, inc in g.get("include", {}).items():
        save(inc["url"], os.path.join(ROOT, a, rel))
