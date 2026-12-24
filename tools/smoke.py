"""After Kenkyujo.bat was opened: is the lab really there, does it save, does it end when asked?"""
import json, os, re, time, urllib.request
from pathlib import Path

data = Path.home() / "Kenkyujo-data"


def call(url, token="", body=None):
    r = urllib.request.Request(url, headers={"X-Lab": token}, data=None if body is None else json.dumps(body).encode())
    with urllib.request.urlopen(r, timeout=20) as f:
        return f.read().decode("utf-8")


for _ in range(60):
    if (data / ".running").exists():
        break
    time.sleep(1)
url = (data / ".running").read_text("utf-8")
token = re.search(r'name="lab" content="([^"]+)"', call(url))[1]
call(url + "/api/do/demo", token, {})
state = json.loads(call(url + "/api/state", token))
assert state["plans"][0]["verdict"] == "合格" and state["auto"]["on"] and state["auto"]["windows"] == (os.name == "nt"), state["plans"]
assert json.loads(call(url + "/api/check", token))["problems"] == []
print("opened, saved and checked:", state["version"], {t: json.loads(call(url + "/api/auto/check", token, {"tool": t}))["state"] for t in ("codex", "claude")})
call(url + "/api/quit", token, {})
time.sleep(4)
try:
    call(url)
except OSError:
    print("ended when asked")
else:
    raise SystemExit("still running after being asked to end")
