"""Kenkyujo: run a research lab of AIs from your own computer. Needs only Python 3.9+."""
import argparse, json, os, secrets, sys, time, webbrowser
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Thread, Timer
from urllib.parse import parse_qs, urlparse

APP = Path(__file__).resolve().parent / "app"
sys.path.insert(0, str(APP))
from lab import AUTO, Busy, Lab, Refused
try:
    from runner import Runner, Stop
except ModuleNotFoundError as e:                  # the edition without automatic sending
    if e.name != "runner":
        raise

    class Stop(Exception):
        pass

    class Runner:
        """Nothing is sent anywhere. Plans still move on by themselves when an answer has been brought in."""
        def __init__(self, lab): self.lab = lab
        def view(self): return dict(on=False, tools={}, jobs=[], trouble="", home="", windows=os.name == "nt")
        def advance(self): self.lab.advance()
        def recheck(self): return 0
        def stop(self, pid=None): return 0
        def close(self): pass

MAX_BODY = 30 * 1024 * 1024


def tell(text, bad=False):
    """Speak in the black window, or in a small box when started without one."""
    if sys.stdout is not None:
        print(text)
    elif os.name == "nt":
        import ctypes
        ctypes.windll.user32.MessageBoxW(None, text, "Kenkyujo", 0x10 if bad else 0x40)


def note_error(lab, kind, e):
    """Keep the last errors in a file, so they can be reported even without a window."""
    line = f"{time.strftime('%Y-%m-%d %H:%M:%S')} {kind} {type(e).__name__}: {str(e)[:300]}"
    if sys.stderr is not None:
        print(line, file=sys.stderr)
    try:
        f = lab.dir / ".errors.log"
        old = f.read_text("utf-8", "replace").splitlines()[-199:] if f.exists() else []
        f.write_text("\n".join([*old, line]) + "\n", "utf-8")
    except OSError:
        pass


def automatic(lab, runner, name, d):
    """Everything about sending by itself. The runner checks the plan again before each request."""
    if not runner.view()["on"]:
        raise Refused("この版には、自動で送る機能がない。")
    if name == "send":
        sent, skipped = [], []
        for x in d["items"]:
            try:
                p = lab.inside("auto_begin", x)
                runner.add(p["tool"], p["id"])
                sent.append(p["id"])
            except Refused as e:
                if len(d["items"]) == 1:
                    raise
                skipped.append({"researcher": x.get("researcher"), "task": x.get("task"), "why": str(e)})
        return {"sent": sent, "skipped": skipped}
    if name == "stop":
        return {"stopped": runner.stop(d.get("id"))}
    if d.get("tool") not in AUTO:
        raise Refused("知らない操作。")
    if name == "check":
        return runner.check(d["tool"])
    raise Refused("知らない操作。")


def handler(lab, token, port, runner):
    hosts = {f"127.0.0.1:{port}", f"localhost:{port}"}

    class H(BaseHTTPRequestHandler):
        def log_message(self, *a): pass

        def reply(self, code, body, kind="application/json"):
            data = body if isinstance(body, bytes) else json.dumps(body, ensure_ascii=False).encode()
            self.send_response(code)
            for k, v in (("Content-Type", f"{kind}; charset=utf-8"), ("Content-Length", str(len(data))),
                         ("Cache-Control", "no-store"), ("X-Content-Type-Options", "nosniff"), ("X-Frame-Options", "DENY"),
                         ("Referrer-Policy", "no-referrer"), ("Content-Security-Policy",
                          "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src data:; "
                          "form-action 'none'; base-uri 'none'; frame-ancestors 'none'")):
                self.send_header(k, v)
            self.end_headers()
            self.wfile.write(data)

        def ours(self):
            """Only this computer's own page may talk to the lab."""
            return self.headers.get("Host") in hosts and secrets.compare_digest(self.headers.get("X-Lab", ""), token)

        def run(self, work):
            try:
                self.reply(200, work())
            except (Refused, Stop) as e:
                self.reply(409, {"error": str(e)})
            except (KeyError, TypeError, ValueError, AttributeError) as e:
                note_error(lab, "内部エラー", e)
                self.reply(400, {"error": "送られた内容を読み取れなかった。画面を読み込み直してください。"})
            except OSError as e:
                note_error(lab, "保存エラー", e)
                self.reply(500, {"error": f"ファイルを保存できなかった。空き容量と、フォルダが開けるかを確かめてください：{lab.dir}"})

        def do_GET(self):
            url = urlparse(self.path)
            if self.headers.get("Host") not in hosts:
                return self.reply(403, {"error": "このパソコンからだけ使える。"})
            page = {"/": ("index.html", "text/html"), "/ui.js": ("ui.js", "text/javascript"), "/md.js": ("md.js", "text/javascript"), "/ui.css": ("ui.css", "text/css")}.get(url.path)
            if page:
                return self.reply(200, (APP / page[0]).read_bytes().replace(b"%TOKEN%", token.encode()), page[1])
            if not self.ours():
                return self.reply(403, {"error": "画面を読み込み直してください。"})
            q = {k: v[0] for k, v in parse_qs(url.query).items()}
            with lab.lock:
                if url.path == "/api/state":
                    return self.run(lambda: {**lab.view(), "auto": runner.view()})
                if url.path == "/api/text":
                    return self.run(lambda: {"text": lab.text(q["kind"], q["id"], int(q.get("v", 0)))})
                if url.path == "/api/search":
                    return self.run(lambda: {"hits": lab.search(q.get("q", ""))})
                if url.path == "/api/check":
                    return self.run(lambda: {"problems": lab.verify()})
                if url.path == "/api/export":
                    return self.reply(200, lab.export(), "application/zip")
            self.reply(404, {"error": "見つからない。"})

        def do_POST(self):
            size = int(self.headers.get("Content-Length") or 0)
            if not self.ours():
                self.close_connection = True
                return self.reply(403, {"error": "画面を読み込み直してください。"})
            if size > MAX_BODY:
                self.close_connection = True
                return self.reply(413, {"error": "1つのファイルは20MBまで。"})
            body, name = self.rfile.read(size), urlparse(self.path).path
            if name == "/api/quit":
                runner.close()
                self.reply(200, {})
                return Thread(target=self.server.shutdown, daemon=True).start()
            def work():
                data = json.loads(body or b"{}")
                if name == "/api/preview":
                    with lab.lock:
                        return {k: v for k, v in lab.build(data).items() if k not in ("base", "gave")}
                if name == "/api/who":
                    with lab.lock:
                        return lab.who_gets_what()
                if name.startswith("/api/auto/"):
                    return automatic(lab, runner, name[10:], data)
                result = lab.act(name.removeprefix("/api/do/"), data)
                if name == "/api/do/pause" and data.get("paused"):
                    result["stopped"] = runner.stop()
                if name[8:] in ("plan", "plan_edit", "revise", "decide", "task_status", "submit", "accept", "pause", "open_early"):
                    runner.advance()
                held = runner.recheck()
                return {**result, "held": held} if held else result
            self.run(work)

    return H


class Server(ThreadingHTTPServer):
    daemon_threads = True
    allow_reuse_address = os.name != "nt"      # on Windows this would let two copies share one address


def serve(folder, port):
    lab, token = Lab(folder, exclusive=True), secrets.token_urlsafe(24)
    server = None
    for p in [port] if port == 0 else [*range(port, port + 20), 0]:       # another program may already use the number
        try:
            server = Server(("127.0.0.1", p), BaseHTTPRequestHandler)
            break
        except OSError:
            continue
    if server is None:
        lab.close()
        raise OSError("使える番号がない")
    lab.write(".running", f"http://127.0.0.1:{server.server_port}")
    lab.runner = Runner(lab)
    server.RequestHandlerClass = handler(lab, token, server.server_port, lab.runner)
    return server, lab, token


def main():
    p = argparse.ArgumentParser(description="AIの研究所を、自分のパソコンで運営する")
    p.add_argument("--data", default=str(Path.home() / "Kenkyujo-data"), help="研究データを置くフォルダ")
    p.add_argument("--port", type=int, default=8760)
    p.add_argument("--no-browser", action="store_true")
    a = p.parse_args()
    for stream in (sys.stdout, sys.stderr):
        if hasattr(stream, "reconfigure"):
            stream.reconfigure(errors="replace")
    try:
        if sys.version_info < (3, 9):
            sys.exit("Python 3.9以上が必要。")
        server, lab, _ = serve(a.data, a.port)
    except Busy:
        note = Path(a.data) / ".running"
        url = note.read_text("utf-8") if note.exists() else ""
        if sys.stdout is not None or a.no_browser:
            tell(f"この研究所は、もう開いている。 {url}")
        if url.startswith("http://127.0.0.1:") and not a.no_browser:
            webbrowser.open(url)
        return
    except Refused as e:
        return tell(str(e), True) or 1
    except ValueError:
        return tell(f"データが壊れていて、戻せる控えも見つからなかった。{a.data} は消さずに、説明書の「戻し方」を見てください。", True) or 1
    except OSError as e:
        return tell(f"始められなかった（{e}）。データの場所 {a.data} に書き込めるかを確かめてください。", True) or 1
    url = f"http://127.0.0.1:{server.server_port}"
    if sys.stdout is not None:
        print(f"研究所を開いた： {url}\nデータの場所　： {a.data}\n終わるときは、画面の「設定」→「ソフトを終える」か、この窓を閉じる。", flush=True)
    if not a.no_browser:
        Timer(0.4, webbrowser.open, [url]).start()
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        lab.runner.close()
        lab.close()


if __name__ == "__main__":
    sys.exit(main())
