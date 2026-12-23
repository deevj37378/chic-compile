"""Realism test: novel views of a try-on result with the multi-angle Space. Writes private/realism/turn/."""
import sys, time, json
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "pipeline"))
import hf
from gradio_client import handle_file

src, prefix, *az = sys.argv[1:]
out = Path("private/realism/turn"); out.mkdir(parents=True, exist_ok=True)
c = hf.client("multimodalart/qwen-image-multiple-angles-3d-camera")
log = []
for a in az:
    t = time.time()
    try:
        r = c.predict(handle_file(src), float(a), 0.0, 1.0, 42, False, 1.0, 4, 1024, 576, api_name="/infer_camera_edit")
    except Exception as e:
        print("FAILED", a, str(e)[:300]); log.append({"az": a, "error": str(e)[:300]}); break
    dest = hf.fetch(r[0], out / f"{prefix}-az{a}.webp")
    log.append({"az": a, "s": round(time.time() - t, 1), "prompt": r[2]}); print(log[-1])
(out / f"{prefix}-log.json").write_text(json.dumps(log, indent=2))
