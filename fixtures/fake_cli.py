"""Stands in for Codex and Claude Code in the tests. KENKYUJO_FAKE names a folder holding plan.json."""
import json, os, sys, time
from pathlib import Path

room = Path(os.environ["KENKYUJO_FAKE"])
plan = json.loads((room / "plan.json").read_text("utf-8"))
argv = sys.argv[1:]


def note(kind, **more):
    name = f"{time.time_ns():020}-{os.getpid()}"         # one file per call: two programs may write at the same moment
    (room / (name + ".part")).write_text(json.dumps(dict(kind=kind, argv=argv, cwd=os.listdir("."), env=sorted(os.environ), **more), ensure_ascii=False), "utf-8")
    os.replace(room / (name + ".part"), room / (name + ".call"))


def out(m):
    print(json.dumps(m), flush=True)


def answer(text):
    code = text.split("： ")[-1].strip("*\n ")
    got = plan.get("answer", "{code}\n判定：合格\n理由" if "「判定：合格」か" in text else "{code}\n答え")
    for needle, answers in plan.get("by", []):       # different answers for different requests, in order
        if needle in text:
            before = [json.loads(x.read_text("utf-8")) for x in sorted(room.glob("*.call"))]
            n = sum(x["kind"] == "send" and needle in x["text"] for x in before) - 1
            got = answers[min(n, len(answers) - 1)]
            break
    if got and "作業状態" not in got and not plan.get("raw"):      # what a well-behaved AI adds when it is asked to
        got += "\n作業状態：完了"
    return got.replace("{code}", code)


if plan.get("crash"):
    sys.exit("error: unexpected argument '--new-thing' found")
if argv[0] == "app-server":
    note("ask")
    for line in sys.stdin:
        m = json.loads(line)
        if m.get("id") in (1, 2, 3):
            got = {1: {}, 2: {"account": plan["account"]}, 3: plan["limits"]}[m["id"]]
            out({"id": m["id"], "result": got} if got is not None else {"id": m["id"], "error": {"message": "x"}})
elif argv[0] == "exec":
    text = sys.stdin.buffer.read().decode("utf-8")
    note("send", text=text)
    print("model: fake-1", file=sys.stderr, flush=True)
    time.sleep(plan.get("slow_codex", plan.get("slow", 0)))
    if plan.get("fail"):
        sys.exit("ERROR: " + plan["fail"])
    Path(argv[argv.index("-o") + 1]).write_text(answer(text), "utf-8")
else:
    sys.stdin.reconfigure(encoding="utf-8")
    for line in sys.stdin:
        m = json.loads(line)
        if m["type"] == "control_request":
            note("ask")
            out({"type": "system"})
            out({"type": "control_response", "response": {"subtype": "success", "request_id": m["request_id"], "response": plan["usage"]}})
        else:
            text = m["message"]["content"]
            note("send", text=text)
            time.sleep(plan.get("slow", 0))
            if plan.get("overage"):
                out({"type": "rate_limit_event", "rate_limit_info": {"status": "allowed", "isUsingOverage": True}})
            bad = plan.get("fail")
            out({"type": "result", "is_error": bool(bad), "result": bad or answer(text), "modelUsage": {"fake-2": {}}})
