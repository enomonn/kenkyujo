"""A small invented lab, so every screen has something real to show."""
from demo_texts import REQUEST, ROUND, TITLE


def finished(lab, who):
    """One question that has already been through a correction, made with the same steps the owner would use."""
    plan = lab.do_plan({"title": TITLE, "request": REQUEST, "kind": "experiment", **who})["id"]
    p = lab.get("plans", plan)
    for n, texts in enumerate(ROUND):
        if n:
            lab.revise(p)
        for t in [t for t in lab.steps(p) if t["status"] == "open"]:
            for rid, text in zip(t["assignees"], texts[t["step"]]):
                sent = lab.do_packet({"researcher": rid, "task": t["id"], "mode": "new", "accept": True})
                lab.do_packet_status({"id": sent["id"], "status": "copied"})
                lab.do_submit({"text": sent["text"].split("： ")[-1].strip("*\n") + "\n" + text})
            if t["step"] != "judge":
                lab.do_task_status({"id": t["id"], "status": "done"})


def fill(lab):
    lab.s["lab"]["demo"] = True
    lab.do_setup({"name": "朝顔研究所（見本）", "goal": "朝顔が一番よく芽を出す水やりの条件を見つける", "phase": "予備実験"})
    def person(name, ai, duty, authority, isolation="未検証", calls=0):
        return lab.do_researcher(dict(name=name, ai=ai, duty=duty, authority=authority, isolation=isolation, max_calls=calls))["id"]
    maker = person("作る役", "Codex", "実験の手順とプログラムを作る", "手順の細部は自分で決めてよい", "指示書による制限")
    plan = person("作戦役", "ChatGPT", "次に何を試すかを考える", "提案まで。決定はしない")
    judge = person("判定役", "Claude", "結果が条件を満たしたか判定する", "判定まで。手順は変えない", "指示書による制限")
    critic = person("欠陥探し役", "Gemini", "手順の弱点を独立に探す", "指摘だけ", calls=1)
    lab.do_material({"name": "実験の決まり.md", "kind": "規約", "audience": "all", "required": True,
                     "text": "# 実験の決まり\n\n1. 条件は、結果を見る前に決めて記録する。\n2. 失敗した回も、全部残す。\n3. 途中で条件を変えたら、新しい実験として数える。\n"})
    steps = "# 発芽実験の手順\n\n- 種は1条件につき20粒\n- 水は毎朝8時に{}ml\n- 7日目に発芽数を数える\n- 室温は20度から25度\n- 窓からの距離は全条件で同じにする\n- 数える人には条件を伝えない\n"
    lab.do_material({"name": "発芽実験の手順.md", "kind": "仕様", "audience": [maker, judge, critic], "text": steps.format(10)})
    lab.do_material({"name": "予備実験の結果.csv", "kind": "実験結果", "audience": [plan, judge],
                     "text": "条件,粒数,発芽\n水5ml,20,9\n水10ml,20,15\n水20ml,20,11\n"})
    lab.do_material({"name": "作戦役の未公開メモ.md", "kind": "所見", "audience": [plan], "text": "水15mlが本命だと思う。まだほかの役には伝えない。\n"})
    for kind, text in (("確定事項", "1条件につき20粒で行う"), ("失敗した方法", "土を毎日入れ替えると、種が傷んで発芽が減った"),
                       ("棄却された仮説", "水は多いほどよい"), ("未解決事項", "室温の影響をまだ調べていない")):
        lab.do_memory({"kind": kind, "text": text, "audience": "all"})
    ok = lab.do_approval({"title": "1条件20粒で実験する", "reason": "10粒では差が見えにくい", "scope": "粒数を変えない範囲の細かい調整"})["id"]
    lab.do_decide({"id": ok, "decision": "approved"})
    ask = lab.do_approval({"title": "温度を一定に保つ箱を使う", "reason": "窓際では、日によって室温が5度変わるため",
                           "merits": "水の量だけの効果が見える", "risks": "予備実験の結果と、そのまま比べられなくなる",
                           "scope": "箱の選定と設置", "opinions": [
                               {"researcher": maker, "stance": "賛成", "note": ""}, {"researcher": plan, "stance": "賛成", "note": ""},
                               {"researcher": critic, "stance": "懸念あり", "note": "前の結果をやり直す必要がある"}]})["id"]
    finished(lab, {"plan": [plan], "make": [maker], "check": [critic, judge], "judge": [plan]})
    first = lab.do_task({"title": "記録用紙を作る", "request": "手順書に合わせて、14日分の記録用紙を表で作る。", "assignees": [maker]})["id"]
    sent = lab.do_packet({"researcher": maker, "task": first, "mode": "new"})
    lab.do_packet_status({"id": sent["id"], "status": "copied"})
    check = lab.do_task({"title": "手順の弱点を独立に確認する", "request": "手順書の弱点を、重要な順に3つまで挙げる。",
                         "assignees": [judge, critic], "blind": True})["id"]
    sent = lab.do_packet({"researcher": critic, "task": check, "mode": "new", "accept": True})
    lab.do_packet_status({"id": sent["id"], "status": "copied"})
    lab.do_submit({"text": sent["text"].split("： ")[-1].strip("*\n") + "\n\n一番の弱点は、窓からの距離が条件ごとに違う可能性があること。"})
    lab.do_task({"title": "次の水の量を提案する", "request": "予備実験の結果から、次に試す水の量を3つ提案する。", "assignees": [plan], "approval": ask})
    lab.do_task({"title": "本番の実験をする", "assignees": [maker], "after": [first, check]})
    done = lab.do_task({"title": "予備実験を集計する", "assignees": [judge]})["id"]
    lab.do_task_status({"id": done, "status": "done"})
