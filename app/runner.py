"""Send packets through Codex and Claude Code on the owner's own flat-rate plans.

Three rules shape this file:
  1. Never spend extra money. Before every single request the plan is asked whether anything
     beyond the flat rate could be charged. If it could, or if that cannot be read, nothing is sent.
  2. Send the packet and nothing else. Each request is a new session in an empty folder,
     without tools, saved chats, personal instructions or plugins.
  3. The text comes from the lab at the last moment (auto_started), never from an earlier copy, so a
     permission taken back while a request waited is respected.
"""
import json, os, queue, re, shutil, signal, subprocess, tempfile, threading, time
from datetime import datetime, timezone
from pathlib import Path

from lab import VERSION, Refused

TOOLS = {"codex": "Codex", "claude": "Claude Code"}
CODEX_HOME = Path.home() / ".kenkyujo" / "codex"      # own login, so personal Codex settings never mix in
PATIENCE = 20 * 60                                    # seconds for one answer
ROOM = 90                                             # used %: stop here, well before anything beyond the plan could start
SCRUB = ("OPENAI_", "CODEX_", "ANTHROPIC_", "CLAUDE_", "CLAUDECODE", "AWS_BEARER_TOKEN_BEDROCK")
EFFORTS = {"codex": ("low", "medium", "high", "xhigh", "max"), "claude": ("low", "medium", "high", "xhigh", "max")}
MODEL = re.compile(r"[A-Za-z0-9][A-Za-z0-9._:\[\]-]{0,60}")
CODEX_OFF = ("shell_tool", "unified_exec", "apps", "plugins", "remote_plugin", "hooks", "browser_use", "browser_use_external",
             "in_app_browser", "computer_use", "image_generation", "view_image", "goals", "multi_agent", "tool_suggest",
             "skill_mcp_dependency_install")


class Stop(Exception):
    """This request will not go out, or did not come back. `every`: the same will happen to the next one."""
    def __init__(self, words, every=False):
        super().__init__(words)
        self.every = every


def environment():
    """The owner's environment without anything that could switch to pay-per-use keys."""
    env = {k: v for k, v in os.environ.items() if not k.upper().startswith(SCRUB) or k.upper() == "CLAUDE_CONFIG_DIR"}
    env.update(CODEX_HOME=str(CODEX_HOME), CLAUDE_CODE_DISABLE_AUTO_MEMORY="1", NO_COLOR="1")
    return env


def find(tool):
    """How to start the program, or None."""
    home, local = Path.home(), Path(os.environ.get("LOCALAPPDATA") or Path.home())
    ext = ".exe" if os.name == "nt" else ""
    places = {"codex": [local / "Programs/OpenAI/Codex/bin/codex.exe", home / ".local/bin" / f"codex{ext}"],
              "claude": [home / ".local/bin" / f"claude{ext}"]}[tool]
    if os.name == "nt":
        places.append(Path(os.environ.get("APPDATA") or home) / "npm" / f"{tool}.cmd")
    else:
        places += [Path("/opt/homebrew/bin") / tool, Path("/usr/local/bin") / tool]
    found = shutil.which(tool) or next((str(p) for p in places if p.is_file()), None)
    return [found] if found else None


def codex_command(start, folder, model, effort):
    out = [*start, "exec", "--sandbox", "read-only", "--skip-git-repo-check", "--ephemeral", "--ignore-user-config", "--ignore-rules",
           "--web-search", "disabled", "--no-subagents", "--no-read-memories"]
    for name in CODEX_OFF:
        out += ["--disable", name]
    out += ["-c", "approval_policy=never", "-c", "project_doc_max_bytes=0", "-c", "skills.include_instructions=false",
            "-C", str(folder), "--color", "never", "-o", str(Path(folder).parent / "answer.txt")]
    return out + (["-m", model] if model else []) + (["--effort", effort] if effort else []) + ["-"]


def claude_command(start, model, effort):
    out = [*start, "-p", "--safe-mode", "--tools", "", "--strict-mcp-config", "--no-session-persistence", "--no-chrome",
           "--disable-slash-commands", "--permission-mode", "dontAsk", "--input-format", "stream-json",
           "--output-format", "stream-json", "--verbose"]
    return out + (["--model", model] if model else []) + (["--effort", effort] if effort else [])


class Child:
    """One program, talked to line by line, that can always be stopped together with whatever it started."""
    def __init__(self, command, cwd, env):
        extra = {"creationflags": subprocess.CREATE_NO_WINDOW} if os.name == "nt" else {"start_new_session": True}
        self.p = subprocess.Popen(command, cwd=str(cwd), env=env, stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                                  stderr=subprocess.PIPE, **extra)
        self.lines, self.err, self.model = queue.Queue(), [], ""
        self.readers = [threading.Thread(target=work, daemon=True) for work in (self._out, self._err)]
        for t in self.readers:
            t.start()

    def _out(self):
        for line in self.p.stdout:
            self.lines.put(line.decode("utf-8", "replace"))
        self.lines.put(None)

    def _err(self):
        for line in (x.decode("utf-8", "replace") for x in self.p.stderr):
            self.err.append(line.rstrip())
            if not self.model and line.startswith("model: "):
                self.model = line[7:].strip()
            del self.err[:-200]

    def write(self, text, close=False):
        def work():                              # a long packet must not block the reading of answers
            try:
                self.p.stdin.write(text.encode())      # bytes: Windows must not rewrite the line ends
                self.p.stdin.flush()
                if close:
                    self.p.stdin.close()
            except (OSError, ValueError):
                pass
        t = threading.Thread(target=work, daemon=True)
        t.start()
        if len(text) < 4000:
            t.join(5)

    def say(self, *messages, close=False):
        self.write("".join(json.dumps(m, ensure_ascii=False) + "\n" for m in messages), close)

    def read(self, until):
        """Next JSON line, or None at the end."""
        while True:
            left = until - time.monotonic()
            if left <= 0:
                raise Stop("時間切れ。返事が来なかったので止めた。")
            try:
                line = self.lines.get(timeout=min(left, 5))
            except queue.Empty:
                continue
            if line is None:
                return None
            try:
                found = json.loads(line)
                if isinstance(found, dict):
                    return found
            except ValueError:
                pass

    def kill(self):
        if self.p.poll() is None:
            try:
                if os.name == "nt":
                    subprocess.run(["taskkill", "/T", "/F", "/PID", str(self.p.pid)], capture_output=True,
                                   creationflags=subprocess.CREATE_NO_WINDOW, timeout=15)
                else:
                    os.killpg(self.p.pid, signal.SIGKILL)
            except (OSError, subprocess.SubprocessError):
                self.p.kill()
        try:
            self.p.wait(10)
        except subprocess.TimeoutExpired:
            return
        for t, f in zip(self.readers, (self.p.stdout, self.p.stderr)):
            t.join(5)
            if not t.is_alive():
                f.close()
        try:
            self.p.stdin.close()
        except (OSError, ValueError):
            pass

    def why(self):
        """The program's own last words. The packet itself may be echoed there, so only error lines count."""
        self.readers[1].join(3)
        hit = [x for x in self.err if re.match(r"(?i)(\S+Z\s+)?(error|fatal|panic|not logged)", x.strip())]
        return hit[-1].strip()[:300] if hit else ""


# ---------- is this certain to cost nothing extra? ----------
def judge(paid, used, words):
    """paid: True / False / None (the plan did not say). used: percentages of the included allowance.
    Anything short of a clear 'no extra charge' means nothing is sent."""
    if paid:
        raise Stop(words, every=True)
    if not used:
        raise Stop("プランの残り枠を読めなかった。追加のお金がかからないと確かめられないので、送らない。", every=True)
    if paid is None:
        raise Stop("有料の追加利用が切れているかを読めなかった。追加のお金がかからないと確かめられないので、送らない。", every=True)
    if max(used) >= ROOM:
        raise Stop(f"プランの枠を{max(used)}%使っている。枠の外に出ないように、{ROOM}%で止めている。枠が戻ってから送ってください。", every=True)
    return {"used": max(used), "paid": paid}


def judge_codex(account, limits):
    a = account.get("account")
    if not a:
        raise Stop("Codexにログインしていない。「自動送信の準備」からログインしてください。", every=True)
    if a.get("type") != "chatgpt":
        raise Stop("Codexが、使った分だけお金がかかるキーでつながっている。ChatGPTのプランでログインし直してください。", every=True)
    plan = a.get("planType")
    if plan not in ("free", "go", "plus", "pro", "prolite", "promax"):
        raise Stop(f"個人の定額プランだと確かめられない（{plan}）。会社や学校のプランは料金の決まりが違うので、送らない。", every=True)
    if limits.get("ordinaryUsageAllowed") is False:
        raise Stop("Codexの定額の枠を使い切っている。枠が戻ってから送ってください。", every=True)
    rows = [x for x in [limits.get("rateLimits"), *(limits.get("rateLimitsByLimitId") or {}).values()] if x]
    credits = [x["credits"] for x in rows if x.get("credits") is not None]
    known = [c for c in credits if isinstance(c.get("hasCredits"), bool) and isinstance(c.get("unlimited"), bool)]
    paid = any(c.get("hasCredits") or c.get("unlimited") for c in credits) or (False if known and known == credits else None)
    used = [w["usedPercent"] for x in rows for w in (x.get("primary"), x.get("secondary")) if w]
    return {"plan": plan, **judge(paid, used, "ChatGPTに、追加で買ったクレジットが残っている。枠が切れると自動で使われて、"
                                              "使わせない設定がないので、Codexへは送らない。コピーして貼る方法は使える。")}


def judge_claude(usage):
    plan, limits = usage.get("subscription_type"), usage.get("rate_limits")
    if not plan:
        raise Stop("Claude Codeが、Claudeの定額プランでログインしていない。「自動送信の準備」からログインしてください。", every=True)
    if not re.match(r"(pro|max|ultra)", plan):
        raise Stop(f"個人の定額プランだと確かめられない（{plan}）。会社や学校のプランは料金の決まりが違うので、送らない。", every=True)
    if not usage.get("rate_limits_available") or not limits:
        raise Stop("プランの残り枠を読めなかった。追加のお金がかからないと確かめられないので、送らない。", every=True)
    windows = [v for k, v in limits.items() if k in ("five_hour", "seven_day") and v]
    used = [w["utilization"] for w in windows if w.get("utilization") is not None]
    extra = limits.get("extra_usage")
    paid = extra.get("is_enabled") if extra else None
    return {"plan": plan, **judge(paid if isinstance(paid, bool) else None, used,
                                  "Claudeの「追加利用（usage credits）」が入になっている。枠が切れるとお金がかかるので送らない。"
                                  "claude.ai の 設定→使用量 で切ってください。")}


class Runner:
    """One line of work per program, so Codex and Claude Code can answer side by side."""
    def __init__(self, lab):
        self.lab, self.guard = lab, threading.RLock()
        self.wait = {t: [] for t in TOOLS}           # packet ids in order
        self.now = {}                                # tool -> (packet id, Child or None, started)
        self.stopped, self.status, self.trouble, self.closing = set(), {}, "", False
        self.find = find

    # ---------- what the screen shows ----------
    def view(self):
        with self.guard:
            jobs = [dict(id=pid, tool=t, state="sending", at=at) for t, (pid, _, at) in self.now.items() if at]
            jobs += [dict(id=pid, tool=t, state="waiting", at=None) for t in TOOLS for pid in self.wait[t]]
            return dict(on=True, tools=self.status, jobs=jobs, trouble=self.trouble, home=str(CODEX_HOME), windows=os.name == "nt")

    def check(self, tool):
        """Is it installed, logged in on a flat-rate plan, and free of extra charges? Sends no request to an AI."""
        start = self.find(tool)
        if not start:
            row = dict(state="missing", words="まだ入っていない")
        else:
            try:
                row = dict(state="ok", words="使える", **self.attempt(tool))
            except Stop as e:
                row = dict(state="login" if "ログイン" in str(e) else "no", words=str(e))
            except (OSError, subprocess.SubprocessError) as e:
                row = dict(state="no", words=f"起動できなかった：{e}")
        row["at"] = datetime.now().isoformat(timespec="seconds")
        self.status[tool] = row
        return row

    # ---------- the line ----------
    def add(self, tool, pid):
        with self.guard:
            self.wait[tool].append(pid)
            if tool not in self.now:
                self.now[tool] = (pid, None, None)
                threading.Thread(target=self.work, args=(tool,), daemon=True).start()

    def work(self, tool):
        while True:
            with self.guard:
                if not self.wait[tool]:
                    del self.now[tool]
                    return
                pid = self.wait[tool].pop(0)
                self.now[tool] = (pid, None, datetime.now(timezone.utc).isoformat(timespec="seconds"))
            try:
                self.one(tool, pid)
                self.advance()
            except Exception as e:               # the lab itself could not be saved: say so, keep the line moving
                self.trouble = f"自動送信の結果を保存できなかった（{pid}）：{e}"

    def one(self, tool, pid):
        model, effort = self.lab.auto_how(pid)
        try:
            if pid in self.stopped:
                raise Stop("中止した。")
            got = self.attempt(tool, model, effort, pid)
        except Stop as e:
            words = "中止した。" if pid in self.stopped else str(e)
            self.lab.inside("auto_failed", {"id": pid, "why": words})
            if e.every:
                self.drop(tool, words)
            return
        except Refused as e:                     # not allowed any more: only this one stays behind
            self.lab.inside("auto_failed", {"id": pid, "why": str(e)})
            return
        except (OSError, subprocess.SubprocessError) as e:
            self.lab.inside("auto_failed", {"id": pid, "why": f"{TOOLS[tool]}を動かせなかった：{e}"})
            return
        finally:
            self.stopped.discard(pid)
        self.lab.inside("auto_done", {"id": pid, "text": got["text"], "ai": got["ai"]})
        if got.get("charged"):                   # should be impossible after the check; if it happens, close the door
            words = "定額の枠の外で動いた知らせが来た。追加のお金がかかった可能性があるので、自動送信を止めた。"
            self.lab.inside("auto_lock", {"tool": tool, "why": words})
            self.drop(tool, words)

    def advance(self):
        self.lab.advance(self.add)

    def recheck(self):
        """After any change: take out of the line, at once, whatever may no longer go out as it was written."""
        with self.guard:
            line = [(t, p) for t in TOOLS for p in self.wait[t]]
        held = 0
        for tool, pid in line:
            words = self.lab.outdated(pid)
            if not words:
                continue
            with self.guard:
                if pid not in self.wait[tool]:
                    continue                     # its turn has just come: the last look before sending will stop it
                self.wait[tool].remove(pid)
            self.lab.inside("auto_failed", {"id": pid, "why": words})
            held += 1
        return held

    def drop(self, tool, words):
        with self.guard:
            rest, self.wait[tool] = self.wait[tool], []
        for pid in rest:
            self.lab.inside("auto_failed", {"id": pid, "why": words})

    def stop(self, pid=None):
        """Stop one, or everything this software started."""
        with self.guard:
            hit = [(t, p) for t in TOOLS for p in self.wait[t] if pid in (None, p)]
            for t, p in hit:
                self.wait[t].remove(p)
            live = [(p, c) for p, c, _ in self.now.values() if pid in (None, p) and p not in [x for _, x in hit]]
            self.stopped.update(p for p, _ in live)
        for _, p in hit:
            self.lab.inside("auto_failed", {"id": p, "why": "中止した。"})
        for _, child in live:
            if child:
                child.kill()
        return len(hit) + len(live)

    def close(self):
        with self.guard:
            children = [c for _, c, _ in self.now.values() if c]
            self.wait = {t: [] for t in TOOLS}
        for c in children:
            c.kill()

    def open(self, tool, pid, command, cwd):
        child = Child(command, cwd, environment())
        with self.guard:
            if pid:
                self.now[tool] = (pid, child, self.now[tool][2])
            if pid in self.stopped:
                child.kill()
        return child

    # ---------- one request ----------
    def attempt(self, tool, model="", effort="", pid=None):
        """Check that it costs nothing extra, then send. Without a packet, only check."""
        start = self.find(tool)
        if not start:
            raise Stop(f"{TOOLS[tool]}がまだ入っていない。「自動送信の準備」を見てください。", every=True)
        room = Path(tempfile.mkdtemp(prefix="kenkyujo-"))
        try:
            (room / "work").mkdir()              # the AI is shown this empty folder and nothing else
            return getattr(self, tool)(start, room / "work", model, effort, pid)
        finally:
            shutil.rmtree(room, ignore_errors=True)

    def codex(self, start, cwd, model, effort, pid):
        CODEX_HOME.mkdir(parents=True, exist_ok=True)
        child, seen = self.open("codex", pid, [*start, "app-server"], cwd), {}
        try:
            child.say({"id": 1, "method": "initialize", "params": {"clientInfo": {"name": "kenkyujo", "title": "Kenkyujo", "version": VERSION}}},
                      {"method": "initialized"}, {"id": 2, "method": "account/read", "params": {}}, {"id": 3, "method": "account/rateLimits/read"})
            until = time.monotonic() + 60
            while not {2, 3} <= set(seen):
                m = child.read(until)
                if m is None:
                    raise Stop(f"Codexに残り枠を聞けなかったので、送らない。{child.why()}", every=True)
                if m.get("id") in (2, 3) and ("result" in m or "error" in m):
                    seen[m["id"]] = m.get("result") or {}
        finally:
            child.kill()
        state = judge_codex(seen[2], seen[3])
        if pid is None:
            return state
        text = self.lab.inside("auto_started", {"id": pid})["text"]
        answer = cwd.parent / "answer.txt"
        child = self.open("codex", pid, codex_command(start, cwd, model, effort), cwd)
        try:
            child.write(text, close=True)
            until = time.monotonic() + PATIENCE
            while child.read(until) is not None:
                pass
            code = child.p.wait(30)
        finally:
            child.kill()
        got = answer.read_text("utf-8", errors="replace").strip() if answer.exists() else ""
        if code or not got:
            raise self.trouble_of(child.why())
        return {"text": got, "ai": f"Codex {child.model or model}".strip(), **state}

    def claude(self, start, cwd, model, effort, pid):
        child = self.open("claude", pid, claude_command(start, model, effort), cwd)
        try:
            child.say({"type": "control_request", "request_id": "k1", "request": {"subtype": "get_usage", "skip_behaviors": True}})
            until, usage = time.monotonic() + 60, None
            while usage is None:
                m = child.read(until)
                if m is None:
                    raise Stop(f"Claude Codeに残り枠を聞けなかったので、送らない。{child.why()}", every=True)
                r = m.get("response") or {}
                if m.get("type") == "control_response" and r.get("request_id") == "k1":
                    usage = r.get("response") or {}
            state = judge_claude(usage)
            if pid is None:
                return state
            text = self.lab.inside("auto_started", {"id": pid})["text"]
            child.say({"type": "user", "message": {"role": "user", "content": text}, "parent_tool_use_id": None}, close=True)
            until, charged = time.monotonic() + PATIENCE, False
            while True:
                m = child.read(until)
                if m is None:
                    raise self.trouble_of(child.why())
                info = m.get("rate_limit_info") or {}
                charged = charged or bool(info.get("isUsingOverage") or info.get("overageInUse"))
                if m.get("type") == "result":
                    break
        finally:
            child.kill()
        got = str(m.get("result") or "").strip()
        if m.get("is_error") or not got:
            raise self.trouble_of(got or " ".join(map(str, m.get("errors") or [])) or child.why())
        used = "、".join(m.get("modelUsage") or {}) or model
        return {"text": got, "ai": f"Claude Code {used}".strip(), "charged": charged, **state}

    @staticmethod
    def trouble_of(words):
        words = " ".join(str(words).split())[:300]
        limit = bool(re.search(r"(?i)usage limit|rate.?limit|hit your|quota|credits?\b|429", words))
        if limit:
            return Stop(f"プランの枠に当たったので止めた。お金は足していない。（{words}）", every=True)
        login = bool(re.search(r"(?i)log ?in|unauthorized|401|authenticat", words))
        return Stop((f"ログインを確かめてください。（{words}）" if login else f"返事を受け取れなかった。（{words or '理由は不明'}）"), every=login)
