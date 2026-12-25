"""Automatic sending, tried against a stand-in for the two programs. No test talks to a real AI."""
import json, os, shutil, sys, threading, time, unittest
from pathlib import Path
from unittest import mock
from test_kenkyujo import HERE, Base
import http.client
from kenkyujo import automatic, serve
from lab import Lab, Refused
import runner
from runner import Runner, Stop, codex_command, claude_command, judge_claude, judge_codex

CODEX_OK = {"account": {"type": "chatgpt", "email": "x", "planType": "plus"},
            "limits": {"ordinaryUsageAllowed": True, "rateLimits": {"credits": {"hasCredits": False, "unlimited": False},
                       "primary": {"usedPercent": 12}, "secondary": {"usedPercent": 40}}}}
CLAUDE_OK = {"usage": {"subscription_type": "pro", "rate_limits_available": True, "rate_limits": {
    "five_hour": {"utilization": 10}, "seven_day": {"utilization": 30}, "extra_usage": {"is_enabled": False}}}}


class Auto(Base):
    def setUp(self):
        super().setUp()
        self.room = Path(self.tmp.name) / "fake"
        self.room.mkdir()
        self.plan()
        for p in (mock.patch.dict(os.environ, {"KENKYUJO_FAKE": str(self.room), "OPENAI_API_KEY": "sk-x", "ANTHROPIC_API_KEY": "sk-y",
                                               "ANTHROPIC_BASE_URL": "http://x", "CLAUDE_CODE_USE_BEDROCK": "1", "CODEX_API_KEY": "z"}),
                  mock.patch.object(runner, "CODEX_HOME", Path(self.tmp.name) / "home")):
            p.start()
            self.addCleanup(p.stop)
        self.run_ = Runner(self.lab)
        self.run_.find = lambda tool: [sys.executable, str(HERE / "fixtures" / "fake_cli.py")]
        self.addCleanup(self.run_.close)
        self.a("researcher", {"id": self.x, "name": "甲", "ai": "Codex", "auto": "codex"})
        self.a("researcher", {"id": self.y, "name": "乙", "ai": "Claude", "auto": "claude"})
        self.a("auto_setup", {"ok": ["codex", "claude"], "limit": 20})

    def plan(self, **more):
        (self.room / "plan.json").write_text(json.dumps({**CODEX_OK, **CLAUDE_OK, **more}), "utf-8")

    def calls(self, kind="send"):
        return [c for c in (json.loads(f.read_text("utf-8")) for f in sorted(self.room.glob("*.call"))) if c["kind"] == kind]

    def send(self, *pairs, wait=True, **kw):
        r = automatic(self.lab, self.run_, "send", {"items": [dict(researcher=r, task=t, **kw) for r, t in pairs]})
        if wait:
            self.quiet()
        return r

    def quiet(self):
        end = time.time() + 30
        while self.run_.now or any(self.run_.wait.values()):
            self.assertLess(time.time(), end, "still busy")
            time.sleep(0.02)
        self.assertEqual(self.run_.trouble, "")
        self.assertEqual(self.lab.verify(), [])

    def until(self, test):
        end = time.time() + 20
        while not test():
            self.assertLess(time.time(), end)
            time.sleep(0.02)

    def packet(self, i=-1):
        return self.lab.s["packets"][i]


class Sending(Auto):
    def test_answers_come_back_by_themselves_from_both(self):
        for who, ai in ((self.x, "Codex fake-1"), (self.y, "Claude Code fake-2")):
            t = self.task(who)
            self.send((who, t))
            s = self.lab.s["submissions"][-1]
            self.assertEqual((s["task"], s["researcher"], s["receipt"], s["ai"]), (t, who, "auto", ai))
            self.assertIn("答え", self.lab.text("submission", s["id"]))
            self.assertEqual(self.lab.stage(self.lab.get("tasks", t), who)[0], "review")

    def test_long_japanese_text_arrives_unchanged(self):
        self.material("長い.md", "あ漢字🙂\"'\\\n" * 40000)
        for who in (self.x, self.y):
            self.send((who, self.task(who)))
            self.assertEqual(self.calls()[-1]["text"], self.lab.text("packet", self.packet()["id"]))

    def test_the_program_gets_an_empty_folder_and_no_keys(self):
        for who in (self.x, self.y):
            self.send((who, self.task(who)))
        self.assertEqual(len(self.calls()), 2)
        for c in self.calls() + self.calls("ask"):
            self.assertEqual(c["cwd"], [])
            for bad in ("OPENAI_API_KEY", "CODEX_API_KEY", "ANTHROPIC_API_KEY", "ANTHROPIC_BASE_URL", "CLAUDE_CODE_USE_BEDROCK"):
                self.assertNotIn(bad, c["env"])

    def test_blind_reviews_side_by_side_stay_sealed_and_equal(self):
        t = self.task(self.x, self.y, blind=True, request="弱点は")
        self.plan(slow=2.5, slow_codex=0.2)
        self.send((self.x, t), (self.y, t), wait=False)
        self.until(lambda: len(self.lab.s["submissions"]) == 1)
        with self.assertRaises(Refused):
            self.lab.text("submission", self.lab.s["submissions"][0]["id"])
        self.quiet()
        self.assertEqual([(s["independent"], s["even"]) for s in self.lab.s["submissions"]], [(True, True)] * 2)

    def test_automatic_sessions_do_not_count_as_the_chat(self):
        self.material("m.md", "本文")
        self.send((self.x, self.task(self.x)))
        self.assertEqual(self.lab.view()["researchers"][0]["chat"], "new")
        self.give(self.x)
        self.send((self.x, self.task(self.x)))
        self.assertEqual(self.lab.view()["researchers"][0]["chat"], "continue")

    def test_answer_without_number_waits_for_the_owner(self):
        self.plan(answer="番号を忘れた答え")
        t = self.task(self.x)
        self.send((self.x, t))
        self.assertEqual(self.lab.s["submissions"], [])
        self.a("accept", {"id": self.packet()["id"]})
        self.assertEqual(self.lab.s["submissions"][-1]["receipt"], "")
        self.assertEqual(self.lab.stage(self.lab.get("tasks", t), self.x)[0], "review")

    def test_answer_is_kept_even_if_the_task_was_dropped_meanwhile(self):
        self.plan(slow=0.6)
        t = self.task(self.x)
        self.send((self.x, t), wait=False)
        self.until(lambda: self.calls())
        self.a("task_status", {"id": t, "status": "dropped"})
        self.quiet()
        self.assertEqual(len(self.lab.s["submissions"]), 1)

    def test_undo_never_swallows_an_answer(self):
        self.plan(slow=0.4)
        self.send((self.x, self.task(self.x)), wait=False)
        self.until(lambda: self.calls())
        self.a("memory", {"kind": "仮説", "text": "メモ", "audience": "all"})
        self.quiet()
        self.refused("取り消せる操作がない", "undo", {})
        self.assertEqual(len(self.lab.s["submissions"]), 1)


class Finished(Auto):
    """An answer that came back by itself goes on only if it says it is whole. Idea and first cases: version 1.1.1."""
    def why(self, answer, step=""):
        t = self.lab.get("tasks", self.task(self.x))
        t["step"] = step
        p = self.lab.inside("auto_begin", {"researcher": self.x, "task": t["id"]})
        p = self.lab.get("packets", p["id"])
        return self.lab.unfinished(p, answer.replace("@", f"{p['id']}-{p['code']}"))

    def test_stops_what_is_not_whole(self):
        for answer, words in (("作業に失敗しました。", "受領番号"), ("P999-FFFFFF\n成果\n作業状態：完了", "受領番号"), ("", "受領番号"),
                              ("@\n一部", "途中で切れた"), ("@\n途中まで\n作業状態：未完了", "終わっていない"), ("@\n途中\n**作業状態：一部のみ**", "終わっていない"),
                              ("@\n作業状態：完了", "中身がない"), ("@\n作業に失敗しました。\n作業状態：完了", "できなかった"),
                              ("@\n申し訳ありませんが、対応できません。\n作業状態：完了", "できなかった"), ("@\nError: no access\n作業状態：完了", "できなかった"),
                              ("@\n作業状態：未完了\n続きは次回\n作業状態：完了", "両方")):
            self.assertIn(words, self.why(answer), answer)

    def test_does_not_trip_over_ordinary_writing(self):
        for answer in ("**@**\n本文\n作業状態：完了", "`@`\n\n本文\n\n**作業状態：完了**", "@\n本文\n「作業状態: 完了」。\n", "@\n```\n本文\n作業状態：完了\n```",
                       "@\n```python\nerror = None\nfailed = 0\n```\n作業状態：完了", "@\n結果\nFailed: 0\nPassed: 12\n作業状態：完了", "@\nFailed: 0\n作業状態：完了",
                       "@\n決めたこと\n保留\n来週決める\n作業状態：完了", "@\n弱点\n1. 前の実験は失敗しました。原因が書いていない\n2. 数が足りない\n作業状態：完了",
                       "@\r\n本文\r\n作業状態：完了\r\n"):
            self.assertEqual(self.why(answer), "", answer)

    def test_a_judge_must_decide_and_say_why(self):
        for answer, words in (("@\n判断が難しい\n作業状態：完了", "どちらか1つ"), ("@\n判定：合格か直しか迷う\n理由\n作業状態：完了", "どちらか1つ"),
                              ("@\n判定：合格\n理由\n判定：直し\n作業状態：完了", "どちらか1つ"), ("@\n判定：合格\n作業状態：完了", "理由がない"),
                              ("@\n**判定：合格**\n理由は十分\n作業状態：完了", ""), ("@\n## 判定：直し\n1. 根拠がない\n作業状態：完了", ""), ("@\n判定：直し。根拠が足りない\n作業状態：完了", "")):
            found = self.why(answer, "judge")
            self.assertTrue(words in found and bool(words) == bool(found), (answer, found))

    def test_a_stopped_answer_goes_nowhere_until_the_owner_takes_it(self):
        self.plan(answer="{code}\n半分だけの案", raw=True)
        i = self.a("plan", {"title": "課題", "request": "x", "kind": "free", "go": True, "plan": [self.x], "make": [self.y]})["id"]
        self.run_.advance()
        self.quiet()
        p = self.packet()
        self.assertEqual((len(self.calls()), self.lab.s["submissions"], p["status"]), (1, [], "failed"))
        self.assertIn("半分だけの案", self.lab.text("held", p["id"]))
        q = next(q for q in self.lab.view()["queue"] if q["kind"] == "packet")
        self.assertEqual(q["held"], p["id"])
        self.plan()
        self.a("accept", {"id": p["id"]})
        self.run_.advance()
        self.quiet()
        self.assertEqual(len(self.calls()), 2)
        self.assertIn("半分だけの案", self.calls()[-1]["text"])
        self.refused("見つからない", "accept", {"id": p["id"]})
        self.assertEqual(self.lab.view()["plans"][0]["state"], "ready", i)

    def test_the_button_on_the_screen_also_moves_the_plan_on(self):
        with mock.patch("runner.Runner.advance") as moved:
            server, lab, token = serve(Path(self.tmp.name) / "web", 0)
            self.addCleanup(lab.close)
            self.addCleanup(server.server_close)
            threading.Thread(target=server.serve_forever, daemon=True).start()
            self.addCleanup(server.shutdown)
            before = moved.call_count
            with mock.patch.object(Lab, "do_accept", lambda self, d: {}):
                c = http.client.HTTPConnection("127.0.0.1", server.server_port)
                c.request("POST", "/api/do/accept", "{}", {"X-Lab": token})
                self.assertEqual(c.getresponse().status, 200)
            self.assertEqual(moved.call_count, before + 1)

    def test_a_stopped_answer_is_guarded_like_any_other(self):
        self.plan(answer="途中", raw=True)
        self.a("researcher", {"id": self.x, "name": "甲", "ai": "Codex", "auto": "codex", "max_calls": 1})
        t = self.task(self.x, self.y, blind=True)
        self.send((self.x, t))
        p = self.packet()
        with self.assertRaisesRegex(Refused, "揃うまで"):
            self.lab.text("held", p["id"])
        with self.assertRaisesRegex(Refused, "1回まで"):       # it did use one request
            self.send((self.x, t))
        f = self.lab.dir / p["held"]["file"]
        old = f.read_bytes()
        f.write_bytes("すり替え".encode())
        self.assertIn("止めた返事", self.lab.verify()[0])
        f.write_bytes(old)
        self.assertTrue(self.a("accept", {"id": p["id"]})["sealed"])

    def test_switching_going_on_off_takes_back_what_has_not_left(self):
        self.plan(slow=0.8)
        ids = [self.a("plan", {"title": n, "request": "x", "kind": "free", "go": True, "plan": [self.x], "make": [self.y]})["id"] for n in "あい"]
        self.run_.advance()
        self.until(lambda: self.calls())
        for i in ids:
            self.a("plan_edit", {"id": i, "go": False})
        self.a("plan_edit", {"id": ids[1], "go": True})        # at once back on: the old request still does not leave
        self.assertEqual(self.run_.recheck(), 1)
        self.a("plan_edit", {"id": ids[1], "go": False})
        self.quiet()
        self.assertEqual((len(self.calls()), len(self.lab.s["submissions"])), (1, 1))     # what had left is still received

    def test_answers_from_before_this_check_wait_for_a_person(self):
        i = self.a("plan", {"title": "課題", "request": "x", "kind": "free", "plan": [self.x], "make": [self.y]})["id"]
        self.send((self.x, self.lab.steps(self.lab.get("plans", i))[0]["id"]))
        self.lab.s["submissions"][0].pop("completion_checked")
        self.a("plan_edit", {"id": i, "go": True})
        self.run_.advance()
        self.quiet()
        self.assertEqual(len(self.calls()), 1)
        self.assertEqual([q["kind"] for q in self.lab.view()["queue"]], ["review"])


class Money(Auto):
    """Nothing may be sent when a charge beyond the flat rate is possible, or cannot be ruled out."""
    def nothing_sent(self, who, part, **plan):
        self.plan(**plan)
        self.send((who, self.task(who)))
        self.assertEqual(self.calls(), [])
        self.assertEqual(self.packet()["status"], "failed")
        self.assertIn(part, self.packet()["why"])
        self.assertIsNone(self.packet()["started"])
        self.assertEqual(self.lab.auto_today(), 0)

    def test_codex(self):
        def limits(**kw):
            return {"rateLimits": {**CODEX_OK["limits"]["rateLimits"], **kw}}
        for part, plan in (
                ("ログインしていない", dict(account=None)),
                ("使った分だけ", dict(account={"type": "apiKey"})),
                ("使った分だけ", dict(account={"type": "amazonBedrock"})),
                ("確かめられない", dict(account={"type": "chatgpt", "planType": "enterprise_cbp_usage_based"})),
                ("クレジット", dict(limits=limits(credits={"hasCredits": True, "unlimited": False, "balance": "5"}))),
                ("クレジット", dict(limits={**limits(), "rateLimitsByLimitId": {"other": {"credits": {"hasCredits": True, "unlimited": False}}}})),
                ("使い切って", dict(limits={**limits(), "ordinaryUsageAllowed": False})),
                ("100%", dict(limits=limits(secondary={"usedPercent": 100}))),
                ("90%", dict(limits=limits(primary={"usedPercent": 90}))),
                ("切れているかを読めなかった", dict(limits=limits(credits=None))),
                ("切れているかを読めなかった", dict(limits=limits(credits={}))),
                ("切れているかを読めなかった", dict(limits=limits(credits={"hasCredits": None, "unlimited": False}))),
                ("読めなかった", dict(limits=limits(primary=None, secondary=None))),
                ("読めなかった", dict(limits=None))):
            with self.subTest(part=part, plan=plan):
                self.nothing_sent(self.x, part, **plan)

    def test_claude(self):
        def usage(**kw):
            return {"usage": {**CLAUDE_OK["usage"], "rate_limits": {**CLAUDE_OK["usage"]["rate_limits"], **kw}}}
        for part, plan in (
                ("ログインしていない", {"usage": {"subscription_type": None, "rate_limits_available": False, "rate_limits": None}}),
                ("確かめられない", {"usage": {**CLAUDE_OK["usage"], "subscription_type": "enterprise"}}),
                ("追加利用", usage(extra_usage={"is_enabled": True})),
                ("100%", usage(five_hour={"utilization": 100})),
                ("91%", usage(seven_day={"utilization": 91})),
                ("切れているかを読めなかった", usage(extra_usage=None)),
                ("切れているかを読めなかった", usage(extra_usage={})),
                ("切れているかを読めなかった", usage(extra_usage={"is_enabled": None})),
                ("読めなかった", usage(five_hour=None, seven_day={"utilization": None})),
                ("読めなかった", {"usage": {**CLAUDE_OK["usage"], "rate_limits": None}})):
            with self.subTest(part=part, plan=plan):
                self.nothing_sent(self.y, part, **plan)

    def test_checked_again_before_every_single_request(self):
        for _ in range(3):
            self.send((self.x, self.task(self.x)), (self.y, self.task(self.y)))
        self.assertEqual((len(self.calls("ask")), len(self.calls())), (6, 6))

    def test_one_refusal_stops_the_rest_of_the_line(self):
        self.plan(account={"type": "apiKey"})
        self.send(*[(self.x, self.task(self.x)) for _ in range(4)])
        self.assertEqual([p["status"] for p in self.lab.s["packets"]], ["failed"] * 4)
        self.assertLessEqual(len(self.calls("ask")), 2)

    def test_hitting_the_limit_midway_stops_and_says_no_money_was_added(self):
        for who in (self.x, self.y):
            self.plan(fail="You've hit your usage limit")
            self.send((who, self.task(who)))
            self.assertIn("お金は足していない", self.packet()["why"])

    def test_a_sign_of_paid_use_locks_the_tool(self):
        self.plan(overage=True)
        self.send((self.y, self.task(self.y)))
        self.assertEqual(len(self.lab.s["submissions"]), 1)
        self.assertEqual(list(self.lab.s["lab"]["auto_ok"]), ["codex"])
        with self.assertRaises(Refused):
            self.send((self.y, self.task(self.y)))

    def test_needs_the_owners_word_first_and_keeps_the_daily_limit(self):
        self.a("auto_setup", {"ok": [], "limit": 20})
        with self.assertRaisesRegex(Refused, "準備"):
            self.send((self.x, self.task(self.x)))
        self.a("auto_setup", {"ok": ["codex"], "limit": 2})
        r = self.send(*[(self.x, self.task(self.x)) for _ in range(3)])
        self.assertEqual((len(r["sent"]), len(r["skipped"]), len(self.calls())), (2, 1, 2))
        self.assertIn("2回まで", r["skipped"][0]["why"])
        self.refused("0から200", "auto_setup", {"ok": [], "limit": 9999})


class Waiting(Auto):
    """What was allowed when a request joined the line may no longer be allowed when its turn comes."""
    def line(self, who, change, part, blind=False):
        """One long request goes first; `change` happens while the second one waits. Nothing old may leave."""
        self.plan(slow=60)
        first, t = self.task(who), self.task(*((self.x, self.y) if blind else (who,)), blind=blind, title="待つ作業")
        before = len(self.calls())
        self.send((who, first), (who, t), wait=False)
        self.until(lambda: len(self.calls()) == before + 1)
        waiting = self.packet()
        self.assertEqual((waiting["task"], waiting["started"]), (t, None))
        change(t)
        self.plan()
        self.run_.stop(self.packet(-2)["id"])
        self.quiet()
        self.assertEqual(len(self.calls()), before + 1, "an outdated request went out")
        self.assertEqual(self.packet()["status"], "failed")
        self.assertIn(part, self.packet()["why"])
        self.assertIsNone(self.packet()["started"])
        return t

    def test_permission_taken_back_while_waiting(self):
        for who, other in ((self.x, self.y), (self.y, self.x)):
            for blind in (False, True):
                m = self.material(f"{who}{blind}.md", "SECRET-BODY")
                self.a("material", {"id": m, "audience": "all"})
                t = self.line(who, lambda t: self.a("material", {"id": m, "audience": [other]}), "変わった", blind)
                self.send((who, t), accept=True)   # sent again, it goes out without the withdrawn text
                self.assertEqual(self.calls()[-1]["text"].count("SECRET-BODY"), 0)
                self.assertNotIn(f"{who}{blind}.md", self.calls()[-1]["text"])
                self.a("material", {"id": m, "retired": True})

    def test_waiting_requests_are_held_the_moment_something_changes(self):
        self.plan(slow=60)
        m = self.material("m.md", "本文")
        t = [self.task(self.x) for _ in range(3)]
        other = self.task(self.y)
        self.send(*[(self.x, i) for i in t], (self.y, other), wait=False)
        self.until(lambda: len(self.calls()) == 2)
        self.assertEqual(self.run_.recheck(), 0)
        self.a("task", {"id": t[1], "title": "変えた", "request": "別", "assignees": [self.x]})
        self.assertEqual(self.run_.recheck(), 1)               # only the one it concerns
        self.a("material", {"id": m, "audience": [self.y]})
        self.assertEqual(self.run_.recheck(), 1)
        self.assertEqual([self.lab.stage(self.lab.get("tasks", i), self.x)[0] for i in t], ["running", "failed", "failed"])
        self.assertEqual(self.run_.recheck(), 0)
        self.assertEqual(len(self.calls()), 2)                  # what had already gone out is left alone
        self.run_.stop()
        self.quiet()

    def test_the_overview_follows_the_same_rule_as_the_packets(self):
        self.material("全員.md", "x")
        self.material("甲だけ.md", "x", [self.x])
        self.material("誰にも.md", "x", [])
        self.a("memory", {"kind": "仮説", "text": "乙の記憶", "audience": [self.y]})
        w = self.lab.who_gets_what()
        self.assertEqual({r["name"]: r["sees"] for r in w["rows"]}, {"全員.md": [self.x, self.y], "甲だけ.md": [self.x], "誰にも.md": [], "乙の記憶": [self.y]})
        for who in (self.x, self.y):
            b = self.lab.build({"researcher": who, "task": None, "mode": "new"})
            self.assertEqual({m["name"] for m in b["materials"]}, {r["name"] for r in w["rows"] if who in r["sees"] and r["name"].endswith(".md")})

    def test_fixed_conditions_never_outlive_a_permission(self):
        m = self.material("m.md", "SECRET-M")
        k = self.a("memory", {"kind": "仮説", "text": "SECRET-K", "audience": "all"})["id"]
        ok = self.a("approval", {"title": "SECRET-A", "audience": "all"})["id"]
        self.a("decide", {"id": ok, "decision": "approved"})
        t = self.task(self.x, self.y, blind=True)
        self.assertEqual(self.give(self.x, t)["text"].count("SECRET"), 3)
        self.a("material", {"id": m, "audience": []})
        self.a("memory", {"id": k, "kind": "仮説", "text": "SECRET-K", "audience": [self.x]})
        self.lab.s["approvals"][0]["audience"] = [self.x]
        self.lab.commit("test")
        self.refused("確かめること", "packet", {"researcher": self.y, "task": t})
        b = self.lab.build({"researcher": self.y, "task": t})
        self.assertNotIn("SECRET", b["text"])
        for part in ("m.md", "研究記憶", "承認"):
            self.assertIn(part, b["warnings"][-1])
        self.answer(self.give(self.y, t, accept=True))
        self.assertFalse(self.lab.s["submissions"][-1]["even"])

    def test_every_other_change_that_matters(self):
        m = self.material("m.md", "旧い本文")
        k = self.a("memory", {"kind": "仮説", "text": "旧い記憶", "audience": "all"})["id"]
        ok = self.a("approval", {"title": "件名", "audience": "all"})["id"]
        person = {"id": self.x, "name": "甲", "ai": "Codex", "auto": "codex"}
        for name, change, part in (
                ("memory hidden", lambda t: self.a("memory", {"id": k, "kind": "仮説", "text": "旧い記憶", "audience": [self.y]}), "変わった"),
                ("bulk", lambda t: self.a("materials_edit", {"ids": [m], "audience": []}), "変わった"),
                ("new version", lambda t: self.a("material", {"id": m, "text": "新しい本文", "audience": "all"}), "変わった"),
                ("retired", lambda t: self.a("materials_edit", {"ids": [m], "retired": True}), "変わった"),
                ("approval", lambda t: self.a("decide", {"id": ok, "decision": "approved"}), "変わった"),
                ("request", lambda t: self.a("task", {"id": t, "title": "待つ作業", "request": "別の依頼", "assignees": [self.x]}), "変わった"),
                ("dropped", lambda t: self.a("task_status", {"id": t, "status": "dropped"}), "取りやめた"),
                ("unassigned", lambda t: self.a("task", {"id": t, "title": "待つ作業", "assignees": [self.y]}), "担当ではない"),
                ("resting", lambda t: self.a("researcher", {**person, "paused": True}), "休止中"),
                ("other tool", lambda t: self.a("researcher", {**person, "auto": "claude"}), "渡し方"),
                ("by hand", lambda t: self.a("researcher", {**person, "auto": ""}), "渡し方"),
                ("model", lambda t: self.a("researcher", {**person, "model": "gpt-x"}), "モデル"),
                ("word taken back", lambda t: self.a("auto_setup", {"ok": ["claude"], "limit": 20}), "準備")):
            with self.subTest(name):
                self.line(self.x, change, part)
                self.a("researcher", person)
                self.a("auto_setup", {"ok": ["codex", "claude"], "limit": 100})

    def test_taken_back_during_the_money_check(self):
        """The last look comes after the slow question to the plan, not before it."""
        for who, judge in ((self.x, "judge_codex"), (self.y, "judge_claude")):
            m = self.material(f"{judge}.md", "SECRET-BODY")
            real = getattr(runner, judge)
            def late(*a):
                self.a("material", {"id": m, "audience": []})
                return real(*a)
            with mock.patch.object(runner, judge, late):
                self.send((who, self.task(who)))
            self.assertEqual((self.calls(), self.packet()["status"]), ([], "failed"))

    def test_unrelated_changes_do_not_get_in_the_way(self):
        self.material("m.md", "本文")
        self.a("researcher", {"id": self.x, "name": "甲", "ai": "Codex", "auto": "codex", "max_calls": 1})
        self.plan(slow=0.6)
        t = self.task(self.x, self.y)
        self.send((self.x, self.task(self.x)), (self.x, t), wait=False)
        self.material("よその資料.md", "x", [self.y])
        self.a("memory", {"kind": "仮説", "text": "乙だけ", "audience": [self.y]})
        self.a("packet", {"researcher": self.y, "task": t, "mode": "new", "pick": []})
        self.quiet()
        self.assertEqual([p["status"] for p in self.lab.s["packets"] if p["via"]], ["received"] * 2)


class Flow(Auto):
    """A question goes through its steps without its owner, and stops wherever a person is needed."""
    JUDGE = "のどちらかだけを書く"

    def start(self, wait=True, **kw):
        got = self.a("plan", {"title": "課題", "request": "知りたい", "plan": [self.x], "make": [self.x], "check": [self.x, self.y],
                              "judge": [self.y], "go": True, **kw})
        self.run_.advance()
        if wait:
            self.quiet()
        return got["id"]

    def plan_of(self, i):
        return next(p for p in self.lab.view()["plans"] if p["id"] == i)

    def steps(self, i):
        return [(t["step"], t["status"]) for t in self.lab.s["tasks"] if t["plan"] == i]

    def test_runs_to_the_verdict_and_waits_there(self):
        self.plan(by=[[self.JUDGE, ["{code}\n**判定：合格**\n理由"]]])
        i = self.start()
        self.assertEqual(self.steps(i), [("plan", "done"), ("make", "done"), ("check", "done"), ("judge", "open")])
        p = self.plan_of(i)
        self.assertEqual((p["verdict"], p["state"], len(self.calls())), ("合格", "ready", 5))
        self.assertTrue(all(s["independent"] and s["even"] for s in self.lab.s["submissions"] if self.lab.get("tasks", s["task"])["step"] == "check"))
        self.a("plan_edit", {"id": i, "close": True})
        self.assertEqual(self.plan_of(i)["state"], "closed")

    def test_sends_work_back_as_often_as_allowed_and_no_more(self):
        self.plan(by=[[self.JUDGE, ["{code}\n判定：直し\n1. ここ", "{code}\n判定: 直し\n1. まだ", "{code}\n判定：合格\n直っている"]], ["直した版の全文", ["{code}\n新しい版"]]])
        i = self.start(rounds=1)
        self.assertEqual((self.plan_of(i)["round"], self.plan_of(i)["verdict"], self.plan_of(i)["state"]), (1, "直し", "ready"))
        again = next(c["text"] for c in self.calls() if "直した版の全文" in c["text"])
        for part in ("1. ここ", "「課題：作る」", "弱点を探す"):
            self.assertIn(part, again)
        self.a("revise", {"id": i, "note": "短くして"})
        self.run_.advance()
        self.quiet()
        self.assertEqual((self.plan_of(i)["round"], self.plan_of(i)["verdict"]), (2, "合格"))
        self.assertTrue(any("短くして" in c["text"] for c in self.calls()))
        self.assertEqual(len(self.calls()), 5 + 4 + 4)

    def test_old_numbers_stay_out_and_the_judge_knows_the_goal(self):
        self.plan(by=[["してはいけないこと", ["x"]], ["うまくいったと言える条件", ["{code}\n合格の条件は三つ"]]])
        self.start()
        judge = self.calls()[-1]["text"]
        self.assertIn("合格の条件は三つ", judge)
        self.assertEqual(len(__import__("re").findall(r"P\d+-[0-9A-F]{6}", judge)), 1)
        self.assertNotIn("自分の言葉で短く書く", judge)
        for text, want in (("P1-ABCDEF\n本文", "本文"), ("**P1－ABCDEF**\n\n本文\n", "本文"), ("本文 P1-ABCDEF", "本文 P1-ABCDEF"), ("P1-ABCDEF", "")):
            self.assertEqual(Lab.bare(text), want)

    def test_without_permission_to_go_on_nothing_moves(self):
        i = self.start(go=False)
        self.assertEqual((self.calls(), self.steps(i)[0]), ([], ("plan", "open")))

    def test_hidden_material_behind_an_answer_stops_the_flow(self):
        m = self.material("社外秘.md", "この一文は外へ出してはいけない大事な秘密である。", [self.x])
        self.plan(by=[["弱点と間違い", ["{code}\n弱点"]], ["案に沿って", ["{code}\n資料に「この一文は外へ出してはいけない大事な秘密である」とある"]]])
        i = self.start(check=[self.y])
        check = next(t for t in self.lab.s["tasks"] if t["step"] == "check")
        self.assertIn("社外秘.md", check["halt"])
        self.assertFalse(any("大事な秘密" in c["text"] and "乙への依頼" in c["text"] for c in self.calls()))
        with self.assertRaisesRegex(Refused, "見せていない資料"):
            self.send((self.y, check["id"]))
        b = self.lab.build({"researcher": self.y, "task": check["id"], "mode": "new"})
        self.assertIn("外へ出してはいけない", b["leaks"][0]["hidden"][0]["quote"])
        self.assertNotIn("社外秘.md", b["text"])
        self.send((self.y, check["id"]), accept=True)      # the owner read it and allowed exactly this
        self.run_.advance()
        self.quiet()
        judge = next(t for t in self.lab.s["tasks"] if t["step"] == "judge")
        self.assertIn("案を考える", judge["halt"])              # the plan was written from it too, and was not read yet
        self.send((self.y, judge["id"]), accept=True)
        self.assertEqual(self.plan_of(i)["state"], "ready")
        self.material("別の秘密.md", "x")
        self.assertEqual(self.lab.s["cleared"][0]["hidden"], [m])

    def test_narrowing_after_the_owner_said_yes_stops_it_again(self):
        m = self.material("a.md", "本文")
        t = self.task(self.x)
        self.send((self.x, t))
        self.a("task_status", {"id": t, "status": "done"})
        n = self.a("task", {"title": "次", "assignees": [self.y], "after": [t], "pass_results": True})["id"]
        self.assertEqual(self.lab.build({"researcher": self.y, "task": n, "mode": "new"})["leaks"], [])
        self.a("material", {"id": m, "audience": [self.x]})
        self.refused("見せていない資料", "packet", {"researcher": self.y, "task": n, "mode": "new"})
        s = self.lab.s["submissions"][0]["id"]
        self.refused("見せていない資料", "promote", {"id": s, "audience": "all"})
        d = self.a("promote", {"id": s, "audience": [self.x]})["id"]
        self.a("materials_edit", {"ids": [d], "audience": "all"})     # widening the copy later does not wash it clean
        self.refused("見せていない資料", "packet", {"researcher": self.y, "mode": "new"})
        self.a("packet", {"researcher": self.y, "mode": "new", "accept": True})
        self.a("packet", {"researcher": self.y, "mode": "new"})       # the same decision is not asked twice

    def test_unknown_origin_counts_as_everything_the_author_could_see(self):
        self.material("a.md", "本文", [self.x])
        t = self.task(self.x)
        self.a("submit", {"task": t, "researcher": self.x, "text": "渡した記録のない答え"})
        self.a("task_status", {"id": t, "status": "done"})
        n = self.a("task", {"title": "次", "assignees": [self.y], "after": [t], "pass_results": True})["id"]
        self.refused("見せていない資料", "packet", {"researcher": self.y, "task": n, "mode": "new"})

    def test_needs_a_person_for_approvals_limits_and_failures(self):
        self.a("auto_setup", {"ok": ["codex", "claude"], "limit": 1})
        i = self.start()
        t = next(t for t in self.lab.s["tasks"] if t["step"] == "make")
        self.assertIn("1回まで", t["halt"])
        self.a("auto_setup", {"ok": ["codex", "claude"], "limit": 50})
        self.plan(fail="You've hit your usage limit")
        self.a("plan_edit", {"id": i, "go": True})
        self.run_.advance()
        self.quiet()
        self.assertEqual(self.lab.stage(t := self.lab.get("tasks", t["id"]), self.x)[0], "failed")
        n = len(self.calls())
        self.run_.advance()                      # it does not try again by itself
        self.quiet()
        self.assertEqual(len(self.calls()), n)
        self.plan()
        self.a("plan_edit", {"id": i, "go": True})
        self.run_.advance()
        self.quiet()
        self.assertEqual(self.steps(i)[-1], ("judge", "open"))

    def test_a_manual_role_in_the_middle_only_pauses_it(self):
        self.a("researcher", {"id": self.y, "name": "乙", "ai": "Claude", "auto": ""})
        i = self.start(check=[self.y], judge=[self.x])
        check = next(t["id"] for t in self.lab.s["tasks"] if t["step"] == "check")
        self.answer(self.give(self.y, check))
        self.run_.advance()
        self.quiet()
        self.assertEqual(self.steps(i)[2:], [("check", "done"), ("judge", "open")])
        self.assertEqual(self.plan_of(i)["state"], "ready")

    def test_pause_holds_everything(self):
        self.a("pause", {"paused": True})
        self.start()
        self.assertEqual(self.calls(), [])
        self.a("pause", {"paused": False})
        self.run_.advance()
        self.quiet()
        self.assertEqual(len(self.calls()), 5)

    def test_verdict_is_read_only_where_it_is_clear(self):
        for text, want in (("P1-ABCDEF\n判定：合格", "合格"), ("## 判定: 直し", "直し"), ("**判定：直し**", "直し"), ("【判定：合格】", "合格"),
                           ("この判定：合格とは言えない", ""), ("判定できない", ""), ("", "")):
            self.assertEqual(Lab.read_verdict(text), want, text)


class Trouble(Auto):
    def test_changed_program_or_empty_answer_is_reported(self):
        for who in (self.x, self.y):
            self.plan(crash=True)
            self.send((who, self.task(who)))
            self.assertIn("--new-thing", self.packet()["why"])
            self.plan(answer="  ")
            t = self.task(who)
            self.send((who, t))
            self.assertEqual(self.packet()["status"], "failed")
            self.assertEqual(self.lab.stage(self.lab.get("tasks", t), who)[0], "failed")
            self.plan()
            self.send((who, t))                 # trying again works
            self.assertEqual(self.lab.stage(self.lab.get("tasks", t), who)[0], "review")

    def test_stop_ends_the_program_and_the_line(self):
        for who in (self.x, self.y):
            self.plan(slow=60)
            before = len(self.lab.s["submissions"])
            self.send(*[(who, self.task(who)) for _ in range(3)], wait=False)
            self.until(lambda: self.calls() and self.calls()[-1]["text"] == self.lab.text("packet", self.packet(-3)["id"]))
            started = time.time()
            self.assertEqual(self.run_.stop(), 3)
            self.quiet()
            self.assertLess(time.time() - started, 10)
            self.assertEqual([p["why"] for p in self.lab.s["packets"][-3:]], ["中止した。"] * 3)
            self.assertEqual(len(self.lab.s["submissions"]), before)

    def test_waiting_too_long_gives_up(self):
        for who in (self.x, self.y):
            self.plan(slow=60)
            with mock.patch.object(runner, "PATIENCE", 1):
                self.send((who, self.task(who)))
            self.assertIn("時間切れ", self.packet()["why"])

    def test_no_double_handling_while_running(self):
        self.plan(slow=60)
        t = self.task(self.x)
        self.send((self.x, t), wait=False)
        self.refused("自動で送っている", "packet", {"researcher": self.x, "task": t})
        self.refused("自動で送っている", "submit", {"researcher": self.x, "task": t, "text": "手で"})
        self.refused("自動で送る文", "packet_status", {"id": self.packet()["id"], "status": "received"})
        name = self.a("backup", {})["name"]
        self.refused("途中", "restore", {"name": name})
        self.run_.stop()
        self.quiet()
        self.a("restore", {"name": name})
        self.assertEqual(self.packet()["status"], "failed")

    def test_closing_in_the_middle_is_not_mistaken_for_success(self):
        self.plan(slow=60)
        t = self.task(self.x)
        self.send((self.x, t), wait=False)
        self.until(lambda: self.calls())
        shutil.copytree(self.dir, self.dir.with_name("cut"))
        lab = Lab(self.dir.with_name("cut"))
        self.assertEqual((lab.s["packets"][-1]["status"], lab.verify()), ("failed", []))
        self.assertIn("分からない", lab.s["packets"][-1]["why"])
        self.run_.stop()
        self.quiet()

    def test_only_what_can_be_sent_is_sent(self):
        import base64
        for who, task, part in ((self.x, None, "作業だけ"), (self.y, "x", "見つからない")):
            with self.assertRaisesRegex(Refused, part):
                self.send((who, task))
        self.a("material", {"name": "図.png", "kind": "その他", "audience": "all", "data": base64.b64encode(b"\x89PNG\0\0").decode()})
        with self.assertRaisesRegex(Refused, "文章ではない"):
            self.send((self.x, self.task(self.x)))
        self.a("pause", {"paused": True})
        with self.assertRaisesRegex(Refused, "一時停止"):
            self.send((self.x, self.task(self.x)))

    def test_model_and_effort_cannot_smuggle_options(self):
        for bad in ("--dangerously-skip", "a b", "x;rm", "a\"b", "％"):
            self.refused("モデル", "researcher", {"id": self.x, "name": "甲", "auto": "codex", "model": bad})
        self.refused("推論", "researcher", {"id": self.x, "name": "甲", "auto": "codex", "effort": "高い"})
        self.a("researcher", {"id": self.x, "name": "甲", "auto": "codex", "model": "gpt-6.1", "effort": "high"})
        self.send((self.x, self.task(self.x)))
        argv = self.calls()[-1]["argv"]
        self.assertEqual((argv[argv.index("-m") + 1], argv[argv.index("--effort") + 1]), ("gpt-6.1", "high"))

    def test_check_never_sends(self):
        for tool in ("codex", "claude"):
            r = automatic(self.lab, self.run_, "check", {"tool": tool})
            self.assertEqual((r["state"], r["paid"]), ("ok", False))
        self.plan(account=None, usage={"subscription_type": None})
        self.assertEqual([self.run_.check(t)["state"] for t in ("codex", "claude")], ["login"] * 2)
        self.run_.find = lambda t: None
        self.assertEqual(self.run_.check("codex")["state"], "missing")
        self.assertEqual(self.calls(), [])


class Carry(Base):
    def test_data_from_v0_2_starts_with_sending_switched_off(self):
        old = Path(self.tmp.name) / "old"
        shutil.copytree(HERE / "fixtures" / "v0.2", old)
        lab = Lab(old)
        self.assertEqual((lab.s["format"], lab.verify(), lab.s["lab"]["auto_ok"]), (4, [], {}))
        self.assertEqual({r["auto"] for r in lab.s["researchers"]}, {""})
        self.assertIn("continue", [r["chat"] for r in lab.view()["researchers"]])
        name = "20261225-064355.zip"             # a backup made by v0.2 still works
        self.assertIn(name, [b["name"] for b in lab.backups()])
        lab.act("restore", {"name": name})
        self.assertEqual((lab.s["format"], lab.verify(), Lab(old).verify()), (4, [], []))

    def test_data_from_v0_3_keeps_its_settings(self):
        old = Path(self.tmp.name) / "old3"
        shutil.copytree(HERE / "fixtures" / "v0.3", old)
        lab = Lab(old)
        self.assertEqual((lab.s["format"], lab.verify(), list(lab.s["lab"]["auto_ok"]), lab.s["lab"]["auto_limit"]), (4, [], ["codex"], 5))
        self.assertTrue(lab.act("plan", {"title": "続き", "make": [lab.s["researchers"][0]["id"]]})["ids"])

    def test_inside_steps_cannot_be_called_from_the_screen(self):
        for name in Lab.INSIDE:
            self.refused("知らない操作", name, {"id": "P1"})
        server, lab, token = serve(Path(self.tmp.name) / "web", 0)
        threading.Thread(target=server.serve_forever, daemon=True).start()
        def go(path, body, head):
            c = http.client.HTTPConnection("127.0.0.1", server.server_port)
            c.request("POST", path, body, head)
            return c.getresponse().status
        self.assertEqual(go("/api/auto/check", '{"tool":"codex"}', {}), 403)
        for path, body in (("auto/work", '{"tool":"codex"}'), ("auto/check", '{"tool":"sh"}'), ("auto/login", '{"tool":"../x"}'), ("do/auto_done", '{"id":"P1"}')):
            self.assertIn(go("/api/" + path, body, {"X-Lab": token}), (400, 409))
        server.shutdown()
        server.server_close()
        lab.close()


if __name__ == "__main__":
    unittest.main()
