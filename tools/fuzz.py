"""Random actions against the permission rules, with an AI that repeats every secret it is shown.

    python tools/fuzz.py <first seed> <runs> <steps>      stops with LEAK or VERIFY and the seed if a rule breaks
"""
import sys,random,shutil,re,collections,json,os,tempfile; sys.path.insert(0, os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "app"))
from lab import Lab, Refused
import lab as LM
LM.os.fsync=lambda *_:None
seed0,runs,steps=map(int,sys.argv[1:]); stat=collections.Counter()
for seed in range(seed0,seed0+runs):
    R=random.Random(seed); d=os.path.join(tempfile.gettempdir(), f"kenkyujo-fuzz-{seed0}"); shutil.rmtree(d,ignore_errors=True); l=Lab(d); l.act("setup",{"name":"f"}); rs=[l.act("researcher",{"name":f"役{i}","ai":"A","auto":R.choice(["","codex","claude"])})["id"] for i in range(4)]
    l.act("auto_setup",{"ok":["codex","claude"],"limit":200}); tok={}; ok_by_owner=collections.defaultdict(set); log=[]
    aud=lambda:R.choice(["all",[],R.sample(rs,R.randint(1,3))]); ids=lambda k:[x["id"] for x in l.s[k]] or ["Z"]
    allowed=lambda m,r:m["audience"]=="all" or r in m["audience"]
    def check(text,r,accept):
        seen=set(re.findall(r"TOK\d+X",text)); bad={t for t in seen if not allowed(next(m for m in l.s["materials"]+l.s["memory"] if m["id"]==tok[t]),r)}
        if accept: ok_by_owner[r]|=bad
        else:
            real=bad-ok_by_owner[r]
            if real: raise SystemExit(f"LEAK seed={seed} {r} {real}\n"+"\n".join(map(str,log[-25:])))
    def leak_names(text,r):
        for m in l.s["materials"]:
            if not allowed(m,r) and not any(o["name"]==m["name"] and allowed(o,r) for o in l.s["materials"]) and re.search(rf"^### 資料：{m['name']}|^- {m['name']}",text,re.M): raise SystemExit(f"NAME seed={seed}")
    def do(n,x):
        log.append((n,x))
        try: r=l.act(n,x) if n not in Lab.INSIDE else l.inside(n,x); stat[n]+=1; return r
        except Refused as e: stat["refused "+n]+=1; return None
    n=0
    def token(): 
        global N; N+=1; return f"TOK{N}X"
    N=seed*100000
    for _ in range(steps):
        k=R.random()
        if k<.10: t=token(); r=do("material",{"name":f"資料{N}","kind":"仕様","text":f"秘密の中身 {t} です","audience":aud(),"required":R.random()<.1}); r and tok.__setitem__(t,r["id"])
        elif k<.15: t=token(); r=do("memory",{"kind":"仮説","text":f"覚え {t}","audience":aud()}); r and tok.__setitem__(t,r["id"])
        elif k<.25: do("materials_edit",{"ids":[R.choice(ids("materials"))],"audience":aud()})
        elif k<.28: do("materials_edit",{"ids":[R.choice(ids("materials"))],"retired":R.random()<.5})
        elif k<.32 and l.s["memory"]: m=R.choice(l.s["memory"]); do("memory",{**{q:m[q] for q in("id","kind","text")},"audience":aud()})
        elif k<.37: do("plan",{"title":f"課題{_}","plan":[R.choice(rs)],"make":[R.choice(rs)],"check":R.sample(rs,R.randint(0,3)),"judge":[R.choice(rs)],"go":R.random()<.6,"rounds":R.randint(0,2)})
        elif k<.40: do("task",{"title":"t","assignees":R.sample(rs,R.randint(1,2)),"after":R.sample(ids("tasks"),min(2,len(l.s["tasks"]))) if l.s["tasks"] else [],"pass_results":True,"blind":R.random()<.3})
        elif k<.62 and l.s["tasks"]:
            t=R.choice([t for t in l.s["tasks"] if t["status"]=="open"] or l.s["tasks"]); r=R.choice(t["assignees"] or rs); acc=R.random()<.15
            p=do("packet",{"researcher":r,"task":R.choice([t["id"],t["id"],t["id"],None]),"mode":R.choice([None,"new","continue"]),"accept":acc})
            if p:
                check(p["text"],r,acc); leak_names(p["text"],r); do("packet_status",{"id":p["id"],"status":R.choice(["copied","copied","sent","received"])})
        elif k<.80:
            ps=[p for p in l.s["packets"] if p["status"] in("copied","sent","received") and p["task"] and p["researcher"]]
            if ps:
                p=R.choice(ps[-6:]); text=l.read(p["file"]).decode(); toks=re.findall(r"TOK\d+X",text); do("submit",{"text":f"{p['id']}-{p['code']}\n判定：{R.choice(['合格','直し'])}\n"+" ".join(toks)+f" {_}"})
        elif k<.84: do("task_status",{"id":R.choice(ids("tasks")),"status":R.choice(["done","open","dropped"])})
        elif k<.86: do("revise",{"id":R.choice(ids("plans"))})
        elif k<.88: do("plan_edit",{"id":R.choice(ids("plans")),"go":R.random()<.7,"close":R.random()<.1})
        elif k<.90: do("undo",{})
        elif k<.91 and l.s["submissions"]: do("promote",{"id":R.choice(ids("submissions")),"audience":aud()}) and tok.update({})
        else:
            for _i in range(30):                             # automatic side, step by step, with changes in between
                m=l.next_move()
                if not m: break
                if m[0]!="begin": do(m[0],m[1]); continue
                p=do("auto_begin",m[1])
                if not p: do("auto_halt",{"id":m[1]["task"],"why":"x"}); continue
                if R.random()<.4: do("materials_edit",{"ids":[R.choice(ids("materials"))],"audience":aud()})
                try: text=l.inside("auto_started",{"id":p["id"]})["text"]; stat["auto sent"]+=1
                except Refused: do("auto_failed",{"id":p["id"],"why":"x"}); stat["auto stopped"]+=1; continue
                check(text,m[1]["researcher"],False); leak_names(text,m[1]["researcher"])
                p=l.get("packets",p["id"]); do("auto_done",{"id":p["id"],"text":f"{p['id']}-{p['code']}\n判定：{R.choice(['合格','直し'])}\n"+" ".join(re.findall(r'TOK\d+X',text))+("\n作業状態：完了" if R.random()<.8 else ""),"ai":"x"})
                p=l.get("packets",p["id"])
                if p.get("held"):
                    stat["held"]+=1
                    if any(x["packet"]==p["id"] for x in l.s["submissions"]): raise SystemExit(f"HELD seed={seed}")
                    if R.random()<.5: do("accept",{"id":p["id"]})
        if _%60==0:
            v=l.verify(full=True); 
            if v: raise SystemExit(f"VERIFY seed={seed} {v}")
            l.view()
    # a promoted answer is the owner's own decision; tokens inside it then belong to the new material
    if l.verify(): raise SystemExit("VERIFY end")
    if json.loads(l.disk)!=l.s: raise SystemExit("disk differs")
print("OK",runs,"runs",dict(sorted(stat.items())))
