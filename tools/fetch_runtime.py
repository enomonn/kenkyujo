"""Download the small Python for the Windows package, check every fingerprint, and unpack it.

    pip install zstandard
    python tools/fetch_runtime.py <empty folder>
"""
import hashlib, io, sys, tarfile, urllib.request, zipfile
from pathlib import Path
from build_windows import SOURCES

import zstandard

BASE = "https://conda.anaconda.org/conda-forge/win-64/"


def main(folder):
    out = Path(folder)
    out.mkdir(parents=True, exist_ok=True)
    for name, want in SOURCES.items():
        with urllib.request.urlopen(BASE + name, timeout=120) as r:
            data = r.read()
        if hashlib.sha256(data).hexdigest() != want:
            raise SystemExit(f"{name}: the fingerprint does not match, stopping")
        part = name.rsplit("-", 2)[0]
        with zipfile.ZipFile(io.BytesIO(data)) as z:
            for inner in z.namelist():
                if inner.endswith(".tar.zst"):
                    raw = zstandard.ZstdDecompressor().stream_reader(io.BytesIO(z.read(inner))).read()
                    with tarfile.open(fileobj=io.BytesIO(raw)) as t:
                        t.extractall(out if inner.startswith("pkg-") else out / f"info_{part}", filter="data")
        print("ok", name)


if __name__ == "__main__":
    main(*sys.argv[1:])
