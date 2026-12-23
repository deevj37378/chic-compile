"""Shared helpers for the figure pipeline: HF token from .env.local (never printed) and
gradio calls that fetch result files directly (the client's own download can stall)."""
from __future__ import annotations

import os
import time
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent


def hf_token() -> str | None:
    if os.environ.get("HF_TOKEN"):
        return os.environ["HF_TOKEN"]
    env = ROOT / ".env.local"
    if env.exists():
        for line in env.read_text().splitlines():
            if line.startswith("HF_TOKEN="):
                return line.split("=", 1)[1].strip() or None
    return None


def client(space: str):
    from gradio_client import Client

    return Client(space, token=hf_token(), verbose=False, download_files=False)


def fetch(file_ref, dest: Path) -> Path:
    """Download a gradio FileData dict / url to dest."""
    url = file_ref
    if isinstance(file_ref, dict):
        url = file_ref.get("url") or file_ref.get("path")
    if not str(url).startswith("http"):
        raise RuntimeError(f"unexpected file reference: {str(url)[:80]}")
    req = urllib.request.Request(url, headers={"Authorization": f"Bearer {hf_token()}"} if hf_token() else {})
    dest.parent.mkdir(parents=True, exist_ok=True)
    with urllib.request.urlopen(req, timeout=180) as r, open(dest, "wb") as f:
        f.write(r.read())
    return dest


def call(space: str, *args, api_name: str, retries: int = 2, **kwargs):
    """Call a Space; on quota errors explain plainly instead of crashing with a stack trace."""
    last = None
    for attempt in range(retries + 1):
        try:
            return client(space).predict(*args, api_name=api_name, **kwargs)
        except Exception as e:  # noqa: BLE001
            msg = str(e)
            last = e
            if "quota" in msg.lower() or "GPU" in msg and "exceeded" in msg:
                raise SystemExit(f"Hugging Face free GPU quota reached for {space}. Try again later. ({msg[:160]})")
            if attempt < retries:
                time.sleep(4 * (attempt + 1))
    raise last  # type: ignore[misc]
