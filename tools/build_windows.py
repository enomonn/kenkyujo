"""Make the ready-to-open Windows version: the software plus a small Python, so nothing has to be installed.

    python tools/build_windows.py <folder with the unpacked conda-forge packages> <out.zip> [--paste]

--paste leaves out runner.py: nothing is ever sent by the software itself, answers are carried by copy and paste.

The packages (python 3.13.18, vc14_runtime, libzlib, libffi for win-64) come from https://conda.anaconda.org/conda-forge/win-64/
and are named with their fingerprints in SOURCES; tools/fetch_runtime.py gets and checks them. Nothing in them is changed; parts this software never uses are left out.
"""
import base64, io, re, sys, time, zipfile
from pathlib import Path

SOURCES = {
    "python-3.13.18-h749f706_101_cp313.conda": "00eedbe88625925181052786c0af8237430436889b75bd0d3a696286c813b967",
    "vc14_runtime-14.52.37029-h0e191be_46.conda": "8291fefd950b3cab8770327ce3db243bb9c6cbe9a4fb9e635dd260bb2bb514d7",
    "libzlib-1.3.2-h6590445_4.conda": "49fabae8c6e54e79121eebd0e627f564c6680ae7b7c8bf8c49a604f3002a8a42",
    "libffi-3.7.0-h3d046cb_1.conda": "613e8077c5cca5df7fe84ade7d5050301bee3c6c4c450ffe61d34a349ab4f11c",
}
HERE = Path(__file__).resolve().parent.parent
CORE = ["python.exe", "pythonw.exe", "python313.dll", "python3.dll", "vcruntime140.dll", "vcruntime140_1.dll", "zlib.dll"]
PARTS = ["_socket.pyd", "select.pyd", "_ctypes.pyd", "unicodedata.pyd", "_queue.pyd", "_overlapped.pyd", "_asyncio.pyd"]
SKIP = {"test", "tests", "idlelib", "tkinter", "turtledemo", "ensurepip", "lib2to3", "site-packages", "__pycache__", "venv", "pydoc_data",
        "sqlite3", "curses", "dbm", "distutils", "_pyrepl", "wsgiref"}
APP = ["kenkyujo.py", "LICENSE"]
GUIDE = "使い方.html"


def guide(paste):
    """The manual as one file, with its pictures inside."""
    text = (HERE / "guide" / "guide.html").read_text("utf-8")
    if not paste:
        for a, b in (("<li>AIへ自動で送ること。この版では、あなたがコピーして貼る。</li>", "<li>CodexとClaude Code以外へ、自動で送ること。準備と決まりは、同じフォルダの README.md にある。</li>"),
                     ("ソフトが外へ送ることはない。", "外へ送るのは、あなたが「自動で送る」を選んだ文だけ。")):
            if a not in text:
                raise SystemExit(f"the manual changed: {a}")
            text = text.replace(a, b)
    version = re.search(r'^VERSION = "(.+)"', (HERE / "app" / "lab.py").read_text("utf-8"), re.M)[1]
    text = text.replace("{{version}}", version)
    return re.sub(r"\{\{(\w+)\}\}", lambda m: "data:image/webp;base64," + base64.b64encode((HERE / "guide" / f"{m[1]}.webp").read_bytes()).decode(), text).encode()


def stdlib(lib):
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as z:
        for f in sorted(lib.rglob("*.py")):
            rel = f.relative_to(lib)
            if not SKIP & set(rel.parts) and rel.name != "turtle.py":
                z.write(f, rel)
    return buf.getvalue()


def main(packed, out, *options):
    packed, top = Path(packed), "Kenkyujo/"
    with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED, compresslevel=9) as z:
        def put(name, data):
            info = zipfile.ZipInfo(top + name, time.localtime()[:6])
            info.compress_type, info.external_attr = zipfile.ZIP_DEFLATED, 0o644 << 16
            z.writestr(info, data)
        put("Kenkyujo.bat", (HERE / "tools" / "Kenkyujo.bat").read_bytes().replace(b"\r\n", b"\n").replace(b"\n", b"\r\n"))
        for name in APP:
            put(name, (HERE / name).read_bytes())
        for f in sorted((HERE / "app").iterdir()):
            if f.is_file() and not (f.name == "runner.py" and "--paste" in options):
                put(f"app/{f.name}", f.read_bytes())
        put(GUIDE, guide("--paste" in options))
        if "--paste" not in options:
            for name in ("README.md", "CHANGELOG.md", "docs/home.png"):
                put(name, (HERE / name).read_bytes())
        for name in CORE:
            put(f"runtime/{name}", (packed / name).read_bytes())
        put("runtime/ffi-8.dll", (packed / "Library/bin/ffi-8.dll").read_bytes())
        for name in PARTS:
            put(f"runtime/{name}", (packed / "DLLs" / name).read_bytes())
        put("runtime/python313.zip", stdlib(packed / "Lib"))
        put("runtime/python313._pth", b"python313.zip\r\n.\r\n")
        put("runtime/LICENSE-Python.txt", (packed / "LICENSE_PYTHON.txt").read_bytes())
        for part in ("libzlib", "libffi", "vc14_runtime"):
            for f in sorted((packed / f"info_{part}").rglob("licenses/**/*")):
                if f.is_file():
                    put(f"runtime/LICENSE-{part}-{f.name}{'' if f.suffix else '.txt'}", f.read_bytes())
    print(out, round(Path(out).stat().st_size / 1e6, 1), "MB")


if __name__ == "__main__":
    main(*sys.argv[1:])
