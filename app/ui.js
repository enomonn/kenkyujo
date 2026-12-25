"use strict";
const token = document.querySelector("meta[name=lab]").content;
const $ = (s, root = document) => root.querySelector(s), $$ = (s, root = document) => [...root.querySelectorAll(s)];
const esc = (x) => String(x ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const PAGES = { home: "研究所", plans: "課題", tasks: "作業", materials: "資料", memory: "研究記憶", people: "研究員", approvals: "承認", ledger: "記録" };
const TOOLS = { codex: "Codex", claude: "Claude Code" };
const WORDS = { running: "送信中", failed: "止まっている", working: "返事待ち", copied: "コピー済み", draft: "下書き", review: "確認待ち", ready: "渡す前", problem: "問題あり", sealed: "提出済み", submitted: "提出済み", blocked: "待機中", idle: "待機中", paused: "休止中" };
const DECIDED = { approved: "承認", rejected: "却下", held: "保留", rethink: "再検討" };
const CHATS = { chatgpt: "https://chatgpt.com/", claude: "https://claude.ai/new", gemini: "https://gemini.google.com/app", codex: "https://chatgpt.com/codex" };
let S, page = "home", stamped = null, showOld = false, picked = new Set(), filter = "", found = null, stale = false;

/* ---------- small things kept in this browser only ---------- */
const store = {
  get(k) { try { return JSON.parse(localStorage.getItem("kenkyujo:" + k)); } catch { return null; } },
  set(k, v) { try { v == null ? localStorage.removeItem("kenkyujo:" + k) : localStorage.setItem("kenkyujo:" + k, JSON.stringify(v)); } catch { /* drafts are a convenience */ } },
};
const night = matchMedia("(prefers-color-scheme: dark)");
function theme() { const t = store.get("theme") || "auto"; document.documentElement.dataset.theme = t === "auto" ? (night.matches ? "dark" : "light") : t; }
night.addEventListener("change", theme); theme();

async function call(path, body) {
  let res;
  try { res = await fetch(path, { method: body ? "POST" : "GET", headers: { "X-Lab": token }, body: body && JSON.stringify(body) }); }
  catch { throw new Error("研究所のソフトが閉じている。起動し直してから、この画面を読み込み直してください。"); }
  const data = await res.json();
  if (!res.ok) throw new Error(data.error);
  return data;
}
const act = async (name, body = {}) => { const r = await call("/api/do/" + name, body); await refresh(); if (r.held) setTimeout(() => toast(`待っていた${r.held}件を、送らずに止めた。今の変更で、中身が合わなくなったため。`), 500); return r; };
async function refresh() { S = await call("/api/state"); stale = false; draw(); watch(); }
/* While something is being sent, look every few seconds. Never redraw under the owner's hands. */
const busyHands = () => dialog.open || found || filter || picked.size || $("details.menu[open]");
function watch() {
  clearTimeout(watch.t); if (!S.auto.jobs.length) return;
  watch.t = setTimeout(async () => {
    const before = S.auto.jobs;
    try { S = await call("/api/state"); } catch { return watch(); }
    if (busyHands()) stale = true; else draw();
    const over = before.filter((j) => !S.auto.jobs.some((k) => k.id === j.id)).map((j) => S.packets.find((p) => p.id === j.id)).filter(Boolean);
    if (over.length) { const good = over.filter((p) => p.status === "received"), bad = over.filter((p) => p.status === "failed"); toast([good.length && `${good.map((p) => nameOf(p.researcher)).join("、")}の返事が届いた。`, bad.length && `${bad.length}件は止まった。`].filter(Boolean).join("")); }
    watch();
  }, 2500);
}
function toast(text, undo) {
  const t = $("#toast"); t.innerHTML = `<span>${esc(text)}</span>${undo && S.undo ? '<button type="button" data-go="undo">取り消す</button>' : ""}`;
  t.classList.add("on"); clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.remove("on"), undo ? 8000 : 4000);
}
const attempt = (fn) => async (...a) => { try { await fn(...a); } catch (e) { toast(e.message); } };

const person = (id) => S.researchers.find((r) => r.id === id), nameOf = (id) => person(id)?.name ?? "不明";
const task = (id) => S.tasks.find((t) => t.id === id), material = (id) => S.materials.find((m) => m.id === id);
const when = (iso) => iso ? new Date(iso).toLocaleString("ja-JP", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" }) : "";
function ago(iso) { const m = Math.max(0, Math.floor((Date.now() - new Date(iso)) / 60000)); return m < 1 ? "たった今" : m < 60 ? `${m}分前` : m < 1440 ? `${Math.floor(m / 60)}時間前` : `${Math.floor(m / 1440)}日前`; }
const audience = (a) => a === "all" ? "全員" : a.length ? a.map(nameOf).join("、") : "誰にも見せない";
const data = (d) => Object.entries(d).map(([k, v]) => `data-${k}="${esc(v)}"`).join(" ");
const btn = (label, go, d = {}, cls = "") => `<button type="button" class="b ${cls}" data-go="${go}" ${data(d)}>${esc(label)}</button>`;
const menu = (items, label = "ほかの操作", face = "⋯") => items.length ? `<details class="menu"><summary aria-label="${label}">${face}</summary><div>${items.map(([l, go, d]) => `<button type="button" data-go="${go}" ${data(d || {})}>${esc(l)}</button>`).join("")}</div></details>` : "";
const facts = (rows) => { const r = rows.filter(([, v]) => v); return r.length ? `<dl class="facts">${r.map(([k, v]) => `<dt>${k}</dt><dd>${esc(v)}</dd>`).join("")}</dl>` : ""; };
const byName = (a, b) => a.name.localeCompare(b.name, "ja", { numeric: true });
const num = (n) => n.toLocaleString("ja-JP");
const chatOf = (r) => r.url || Object.entries(CHATS).find(([k]) => (r.ai || "").toLowerCase().includes(k))?.[1] || "";

/* ---------- screens ---------- */
function draw() {
  const L = S.lab;
  document.title = (L.name && S.queue.length ? `(${S.queue.length}) ` : "") + (L.name || "研究所");
  if (!L.name) return welcome();
  if (!$("#q")) {
    $("#top").innerHTML = `<h1></h1><form role="search"><input id="q" type="search" placeholder="全部から探す" aria-label="全部から探す" autocomplete="off"></form><div id="gear"></div>`;
    const q = $("#q"); let wait;
    const go = () => { clearTimeout(wait); wait = setTimeout(attempt(async () => { const w = q.value.trim(); found = w ? (await call("/api/search?q=" + encodeURIComponent(w))).hits : null; draw(); }), 250); };
    q.addEventListener("input", (e) => { if (!e.isComposing) go(); }); q.addEventListener("compositionend", go);
    q.form.addEventListener("submit", (e) => { e.preventDefault(); go(); });
  }
  $("#top h1").textContent = L.name;
  $("#gear").innerHTML = menu([["研究所の設定", "setup"], ...(S.auto.on ? [["自動送信の準備", "autosetup"]] : []), L.paused ? ["資料の配布を再開する", "resume"] : ["資料の配布を一時停止する", "stop"], ...(L.demo ? [["見本を片づけて始める", "leave"]] : []), ["ソフトを終える", "quit"]], "設定", "設定");
  const counts = { plans: S.plans.filter((p) => p.state !== "closed").length, tasks: S.tasks.filter((t) => t.status === "open").length, approvals: S.approvals.filter((a) => a.status === "pending").length, ledger: S.problems.length };
  $("#nav").innerHTML = Object.entries(PAGES).map(([k, v]) => `<button type="button" data-page="${k}" ${k === page && !found ? 'aria-current="page"' : ""}>${v}${counts[k] ? `<b>${counts[k]}</b>` : ""}</button>`).join("");
  $("#main").innerHTML = (L.demo && page === "home" && !found ? `<div class="notice calm"><div class="head"><p>これは見本。何を押しても大丈夫。</p>${btn("見本を片づけて始める", "leave")}</div></div>` : "")
    + (L.paused ? `<div class="notice"><h3>資料の配布を一時停止している</h3><p>新しい文は渡せない。${S.auto.on ? "自動で送っていた分は中止した。" : ""}自分で貼ったAIや、実験のプログラムは、このソフトからは止められない。</p><div class="row">${btn("再開する", "resume")}</div></div>` : "")
    + (S.auto.trouble ? `<div class="notice bad"><p>${esc(S.auto.trouble)}</p></div>` : "") + jobsBox()
    + (S.rescued ? `<div class="notice bad"><h3>壊れたデータから戻した</h3><p>読めなくなったファイルは ${esc(S.rescued)} として残してある。最近の作業が抜けていないか確かめてください。</p></div>` : "")
    + (S.mirror_error ? `<div class="notice bad"><p>${esc(S.mirror_error)}</p></div>` : "")
    + (S.problems.length && page !== "ledger" ? `<div class="notice bad"><h3>記録に合わない所が${S.problems.length}件ある</h3><p>ソフトの外で、ファイルが変わった可能性がある。</p><div class="row">${btn("確かめる", "page", { to: "ledger" })}</div></div>` : "")
    + (found ? results() : VIEWS[page]());
  stamped = null;
}
function welcome() {
  $("#top").innerHTML = "<h1>Kenkyujo</h1>"; $("#nav").innerHTML = "";
  $("#main").innerHTML = `<h2>研究所をつくる</h2><p>最初に決めるのは名前だけ。使うAIも、同じ画面で選べる。データはこのパソコンの中だけに保存される。</p>
    <div class="row">${btn("研究所をつくる", "begin", {}, "main big")}${btn("見本を開いて試す", "demo", {}, "big")}</div><p class="quiet">保存場所：${esc(S.folder)}</p>`;
}
const head = (title, text, buttons = "") => `<div class="head"><div><h2>${title}</h2><p class="quiet">${text}</p></div><div class="row">${buttons}</div></div>`;
const empty = (text) => `<ul class="list"><li><p>${text}</p></li></ul>`;
const oldBtn = (n, what) => n ? btn(showOld ? `${what}を隠す` : `${what}も見る（${n}）`, "old") : "";

function jobsBox() {
  if (!S.auto.jobs.length) return "";
  return `<div class="notice calm"><div class="head"><div><h3>自動で送っている</h3><ul>${S.auto.jobs.map((j) => { const p = S.packets.find((x) => x.id === j.id); return `<li>${p ? `${esc(nameOf(p.researcher))}「${esc(task(p.task)?.title)}」` : j.id}<span class="quiet">　${TOOLS[j.tool]}、${j.state === "sending" ? `${ago(j.at)}に開始` : "順番待ち"}</span></li>`; }).join("")}</ul></div>${btn(S.auto.jobs.length > 1 ? "全部中止する" : "中止する", "autostop")}</div></div>`;
}
/* Ask the plans themselves, before the button is pressed. The runner asks again right before each request. */
async function money(tools) {
  const box = $("#money"), says = Object.fromEntries(tools.map((t) => [t, null]));
  const draw = () => { box.innerHTML = `<ul class="pick">${tools.map((t) => { const s = says[t]; return `<li><span><strong>${TOOLS[t]}</strong></span><span class="${s && s.state !== "ok" ? "error" : "quiet"}">${!s ? "枠とお金を確かめている…" : s.state === "ok" ? `枠は${s.used}%使用。追加のお金はかからない` : `今は送らない：${esc(s.words)}`}</span></li>`; }).join("")}</ul>`; };
  if (!box) return; draw();
  await Promise.all(tools.map(async (t) => { try { says[t] = await call("/api/auto/check", { tool: t }); } catch (e) { says[t] = { state: "no", words: e.message }; } if (dialog.contains(box)) draw(); }));
}
const autoReady = () => S.queue.filter((q) => q.kind === "packet" && q.auto && !q.failed && !q.halt);

function results() {
  const GOES = { material: "資料", memory: "研究記憶", task: "作業", approval: "承認", submission: "提出" };
  return head("探した結果", `${found.length}件${found.length === 60 ? "以上" : ""}。封印中の答えは、探す対象に入れていない。`, btn("検索を閉じる", "unfind"))
    + (found.length ? `<ul class="list">${found.map((h) => `<li><div class="grow"><button type="button" class="link" data-go="open" ${data({ kind: h.kind, id: h.id })}>${esc(h.title)}</button><p class="quiet">${esc(h.piece)}</p></div><span class="mark">${GOES[h.kind]}</span></li>`).join("")}</ul>` : empty("見つからなかった。言葉を短くすると見つかりやすい。"));
}
const needButton = (q) => ({ approval: ["内容を見る", "page", { to: "approvals" }], packet: q.held ? ["止めた返事を見る", "held", { id: q.held, r: q.researcher, t: q.id }] : [q.failed ? "もう一度" : "渡す", "packet", { r: q.researcher, t: q.id }], review: q.plan && S.plans.find((p) => p.id === q.plan)?.state === "ready" ? ["読んで決める", "report", { id: q.plan }] : ["読んで決める", "review", { id: q.id }], assign: ["担当を決める", "task", { id: q.id }], problem: ["作業を見る", "page", { to: "tasks" }] })[q.kind];
function peopleMenu(b) {
  const id = b.task && task(b.task)?.drafts[b.id];
  const job = b.task && S.packets.find((p) => p.status === "running" && p.researcher === b.id && p.task === b.task);
  return menu([...(job ? [["送るのを中止する", "autostop", { id: job.id }]] : []), ...(["copied", "working"].includes(b.state) ? [["返事を手で入れる", "submit", { t: b.task, r: b.id }], ...(b.state === "copied" ? [["AIに貼った", "sent", { id }]] : []), ["AIに届いたのを確かめた", "arrived", { id }], ["文を作り直す", "packet", { r: b.id, t: b.task }], ["渡すのをやめる", "discard", { id }]] : []), ["新しいチャットへ引き継ぐ", "packet", { r: b.id, t: "", mode: "new" }], ["設定・交代", "person", { id: b.id }]], `${nameOf(b.id)}のほかの操作`);
}
const eventName = (e) => { const d = e.detail; return [e.what, d.title || d.name || (d.researcher ? nameOf(d.researcher) + (d.task && task(d.task) ? `「${task(d.task).title}」` : "") : "") || (d.undone || "") || (d.count ? `${d.count}件` : "")].filter(Boolean); };
const logRow = (e, full) => { const [a, b] = eventName(e); return `<li><time>${when(e.at)}</time><span class="grow">${esc(a)}${b ? `：${esc(b)}` : ""}</span>${full ? `<span class="quiet">${e.n}</span>` : ""}</li>`; };

const VIEWS = {
  home() {
    const h = new Date().getHours(), hi = h < 4 ? "こんばんは" : h < 11 ? "おはよう" : h < 18 ? "こんにちは" : "こんばんは";
    const first = !S.researchers.length ? ["使っているAIを、研究員として登録する。", btn("研究員を登録する", "person", {}, "main")] : !S.tasks.length ? ["やりたいことを1つ書くと、案・作る・確認・判定の作業ができる。", btn("課題を始める", "plan", {}, "main") + btn("資料のフォルダを入れる", "files") + (!S.auto.on || S.researchers.some((r) => r.auto) ? "" : btn("自動で送る準備をする", "autosetup"))] : null;
    const problems = S.queue.filter((q) => q.kind === "problem").length, running = S.board.filter((b) => ["copied", "working", "running", "sealed", "submitted"].includes(b.state)).length, need = S.queue.length - problems;
    const cell = (n, w, to, c = "") => `<button type="button" class="${c} ${n ? "" : "zero"}" data-go="page" data-to="${to}"><strong>${n}</strong><span>${w}</span></button>`;
    const many = autoReady();
    const hero = many.length ? { t: `${many.length}件を、AIへ自動で送れる`, w: many.map((q) => `${nameOf(q.researcher)}「${q.title}」`).slice(0, 3).join("、") + (many.length > 3 ? "ほか" : ""), b: btn(`自動で送る（${many.length}件）`, "autoall", {}, "main big") }
      : S.waiting ? { t: "AIの返事が終わったら、取り込む", w: "返事を全部コピーしてから、右のボタンを押す。", b: btn("返事を取り込む", "take", {}, "main big") }
      : S.queue.length ? { t: S.queue[0].title, w: S.queue[0].words, b: btn(...needButton(S.queue[0]), "main big"), q: S.queue[0] } : null;
    const rest = S.queue.filter((q) => q !== hero?.q && !(many.length && many.includes(q)));
    return `<div class="head"><div><p>${hi}${S.lab.owner ? `、${esc(S.lab.owner)}` : ""}。</p><h2>${esc(S.lab.goal || "目標はまだ決めていない")}</h2><p class="quiet">${[S.lab.phase && esc(S.lab.phase), S.progress.all && `作業${S.progress.all}件のうち${S.progress.done}件が終了`].filter(Boolean).join("、")}</p></div>
      <div class="row">${S.waiting && many.length ? btn("返事を取り込む", "take", {}, "big") : ""}${S.researchers.length && S.tasks.length ? btn("課題を足す", "plan", {}, "big") : ""}</div></div>
      ${first ? `<div class="notice calm"><h3>次にすること</h3><p>${first[0]}</p><div class="row">${first[1]}</div></div>` : `<div class="counts">${cell(need, "あなたの番", "home")}${cell(running, "進行中", "tasks")}${cell(problems, "問題あり", "tasks", "bad")}</div>`}
      ${hero && !first ? `<section class="next need ${hero.q?.kind === "problem" ? "problem" : ""}"><div class="grow"><p class="quiet">次にすること</p><strong>${esc(hero.t)}</strong><p class="quiet">${esc(hero.w)}</p></div>${hero.b}</section>` : ""}
      ${rest.length ? `<section><h3>そのあと</h3><ul class="list need">${rest.map((q) => `<li class="${q.kind === "problem" ? "problem" : ""}"><div class="grow"><strong>${esc(q.title)}</strong><br><span class="quiet">${esc(q.words)}</span></div>${btn(...needButton(q))}</li>`).join("")}</ul></section>` : S.tasks.length && !hero ? '<p class="quiet">今、あなたを待っているものはない。</p>' : ""}
      ${S.plans.some((p) => p.state !== "closed") ? `<section><h3>進んでいる課題</h3><ul class="list task">${S.plans.filter((p) => p.state !== "closed").slice(-4).reverse().map(planItem).join("")}</ul></section>` : ""}
      ${S.board.length ? `<section><h3>研究員</h3><ul class="list people">${S.board.map((b) => `<li class="${b.state} ${b.state === "paused" ? "off" : ""}"><span class="dot"></span><span class="nm">${esc(nameOf(b.id))}</span><span class="st">${WORDS[b.state]}</span><span class="what">${b.title ? `${esc(b.title)}<br>` : ""}<span class="quiet">${b.state === "ready" ? "" : esc(b.words)}${b.since ? `${b.words.endsWith("。") ? "" : "、"}${ago(b.since)}` : ""}${b.more ? `　ほか${b.more}件` : ""}</span></span><span class="go">${peopleMenu(b)}</span></li>`).join("")}</ul></section>` : ""}
      ${S.ledger.length ? `<section><h3>最近の記録</h3><ul class="list log">${S.ledger.slice(0, 5).map((e) => logRow(e)).join("")}</ul></section>` : ""}`;
  },
  tasks() {
    const rank = { problem: 0, open: 1, done: 2, dropped: 3 }, closed = S.tasks.filter((t) => ["done", "dropped"].includes(t.status)).length;
    const list = S.tasks.filter((t) => showOld || !["done", "dropped"].includes(t.status)).sort((a, b) => rank[a.status] - rank[b.status]);
    return head("作業", "課題の中の1段ずつが、1つの作業。課題と関係なく、1つだけ作ることもできる。", oldBtn(closed, "終わった作業") + btn("作業を1つ作る", "task", {}, "main"))
      + (list.length ? `<ul class="list task">${list.map(taskItem).join("")}</ul>` : empty(S.tasks.length ? "進行中の作業はない。" : "まだ作業がない。"));
  },
  plans() {
    const list = [...S.plans].reverse().sort((a, b) => (a.state === "closed") - (b.state === "closed"));
    return head("課題", "1つの課題が、案・作る・確認・判定の順に進む。", btn("課題を足す", "plan", {}, "main"))
      + (list.length ? `<ul class="list task">${list.map(planItem).join("")}</ul>` : empty("まだ課題がない。やりたいことを1つ書くところから始める。"));
  },
  materials() {
    const closed = S.materials.filter((m) => m.retired).length, all = S.materials.filter((m) => showOld || !m.retired);
    return head("資料", `${all.length}件。見せる相手を決めていない資料は、誰にも渡らない。`, oldBtn(closed, "使わない資料") + (S.researchers.length ? btn("誰に何が渡るか", "who") : "") + btn("文章を貼って足す", "paste") + btn("フォルダやファイルを入れる", "files", {}, "main"))
      + (all.length ? `<input type="search" id="filter" value="${esc(filter)}" placeholder="名前や種類でしぼる" aria-label="名前や種類でしぼる" autocomplete="off"><div id="stock">${stock()}</div>` : empty("まだ資料がない。今ある研究のフォルダを、丸ごと入れられる。"));
  },
  memory() {
    const shown = S.memory.filter((m) => showOld || !m.retired), closed = S.memory.filter((m) => m.retired).length;
    return head("研究記憶", "AIやチャットを替えても、ここに書いたことは引き継がれる。", oldBtn(closed, "取り下げた分") + btn("記憶を足す", "memory", {}, "main"))
      + (shown.length ? S.options.memory.filter((k) => shown.some((m) => m.kind === k)).map((k) => `<section><h3>${k}</h3><ul class="list">${shown.filter((m) => m.kind === k).map((m) => `<li class="${m.retired ? "off" : ""}"><div class="grow"><p>${esc(m.text)}</p><p class="quiet">${[m.source && `出どころ：${esc(m.source)}`, `見せる相手：${esc(audience(m.audience))}`].filter(Boolean).join("　")}</p></div>${menu([["直す", "memory", { id: m.id }], ...(m.past.length ? [[`前の内容を見る（${m.past.length}）`, "past", { id: m.id }]] : [])])}</li>`).join("")}</ul></section>`).join("") : empty("まだ何もない。決まったことと、失敗した方法から書くと、同じ失敗を頼まずに済む。"));
  },
  people() {
    return head("研究員", "AIを替えても、履歴と担当はそのまま残る。", (S.researchers.length ? btn("誰に何が渡るか", "who") : "") + btn("研究員を登録する", "person", {}, "main"))
      + (S.researchers.length ? `<ul class="list task">${S.researchers.map((r) => { const good = S.options.proven.includes(r.isolation), bad = r.isolation === "情報漏れを確認", live = S.materials.filter((m) => !m.retired);
        return `<li class="${r.paused ? "off" : ""}"><div class="grow"><h3>${esc(r.name)}</h3><span class="mark ${bad ? "need" : good ? "good" : "warn"}">隔離：${r.isolation}${r.isolation === "未検証" ? "" : "（本人申告）"}</span>
        ${facts([["AI", [r.ai, r.model, r.effort].filter(Boolean).join("、")], ["担当", r.duty], ["判断の範囲", r.authority], ["渡し方", !S.auto.on ? "" : r.auto ? `${TOOLS[r.auto]}で自動で送る` : "コピーして貼る"], ["渡せる資料", `${live.length}件のうち${live.filter((m) => m.audience === "all" || m.audience.includes(r.id)).length}件`], ["今のチャット", r.auto ? "" : r.chat === "new" ? "何が届いているか未確認。次は新しいチャットへ全部渡す" : "届いたのを確認済み。次は変わった所だけ渡せる"], ["回数の上限", r.max_calls ? `1作業につき${r.max_calls}回` : ""], ["確かめ方", r.evidence], ["交代", r.history.map((h) => `${when(h.at)} ${h.from || "未設定"}から${h.to || "未設定"}へ`).join("\n")]])}</div>
        ${btn("引き継ぎを作る", "packet", { r: r.id, t: "" })}${menu([["設定・交代", "person", { id: r.id }]])}</li>`; }).join("")}</ul>
        <p class="quiet">このソフトが保証するのは「渡す文に、権限外の資料を入れない」ことまで。自分で貼った先のAIが、ほかの方法でファイルを開くのは止められない。${S.auto.on ? "自動で送る時は、空のフォルダで、道具を全部切って動かす。" : ""}隔離の状態は、あなたの申告をそのまま表示している。</p>` : empty("まだ研究員がいない。使っているAIを1つずつ登録する。"));
  },
  approvals() {
    const rank = { pending: 0, rethink: 1, held: 2, approved: 3, rejected: 3 };
    return head("承認", "承認した内容は、次から渡す文に「もう一度求めなくてよい」と入る。", btn("承認する事を足す", "approval", {}, "main"))
      + (S.approvals.length ? `<ul class="list task">${[...S.approvals].reverse().sort((a, b) => rank[a.status] - rank[b.status]).map((a) => { const open = !["approved", "rejected"].includes(a.status);
        return `<li><div class="grow"><h3>${esc(a.title)}</h3>${facts([["理由", a.reason], ["良くなる点", a.merits], ["困る点", a.risks], ["任せる範囲", a.scope], ["意見", a.opinions.map((o) => `${nameOf(o.researcher)}：${o.stance}${o.note ? `（${o.note}）` : ""}`).join("\n")], ["ひとこと", a.comment]])}</div>
        ${a.decided ? `<div class="seal ${a.status === "approved" ? "" : "cold"} ${stamped === a.id ? "fresh" : ""}">${DECIDED[a.status]}<small>${new Date(a.decided).toLocaleDateString("ja-JP", { month: "numeric", day: "numeric" })}</small></div>` : ""}
        ${open ? btn("承認する", "decide", { id: a.id, d: "approved" }, "main") + menu([["却下する", "decide", { id: a.id, d: "rejected" }], ["保留にする", "decide", { id: a.id, d: "held" }], ["再検討に戻す", "decide", { id: a.id, d: "rethink" }], ["内容を直す", "approval", { id: a.id }]]) : ""}</li>`; }).join("")}</ul>` : empty("判断を待っているものはない。"));
  },
  ledger() {
    const STATUS = { running: "自動で送っている", failed: "止まっている", draft: "下書き", copied: "コピー済み（送信は未確認）", sent: "貼った（本人申告）", received: "届いた", discarded: "取り消し", replaced: "作り直した" };
    return head("記録", "したことは全部、1行ずつ残る。", btn("全部を点検する", "check") + btn("データを書き出す", "export", {}, "main"))
      + (S.problems.length ? `<div class="notice bad"><h3>合わない所が${S.problems.length}件ある</h3><ul>${S.problems.map((p) => `<li>${esc(p)}</li>`).join("")}</ul><div class="row">${btn("理由を書いて、今の状態で続ける", "acknowledge")}</div></div>` : `<div class="notice calm"><p>合わない所はない。ただし、記録を全部まとめて作り直されると、このパソコンの中だけでは見抜けない。防ぐには、別の場所にも控えを置く。</p></div>`)
      + `<section><h3>したこと</h3><ul class="list log">${S.ledger.map((e) => logRow(e, true)).join("") || "<li>読める記録がない。</li>"}</ul></section>
      ${S.packets.length ? `<section><h3>渡した文</h3><p class="quiet">合計（目安）　${Object.entries(S.spent).map(([r, n]) => `${esc(nameOf(r))}：約${num(n)}トークン`).join("　") || "まだない"}</p><ul class="list log">${S.packets.slice(0, 30).map((p) => `<li><time>${when(p.at)}</time><span class="grow"><button type="button" class="link" data-go="read" data-kind="packet" data-id="${p.id}">${esc(nameOf(p.researcher))}${p.task ? `「${esc(task(p.task)?.title)}」` : "への引き継ぎ"}</button></span><span class="quiet">${STATUS[p.status]}${p.status === "received" ? (p.receipt === "auto" ? "（自動確認）" : p.via ? "（返事あり、番号なし）" : "（本人申告）") : p.why ? `：${esc(p.why)}` : ""}${p.via ? `　${TOOLS[p.via]}` : ""}　約${num(p.tokens)}</span></li>`).join("")}</ul></section>` : ""}
      <section><div class="head"><div><h3>控え</h3><p class="quiet">10分以上あけて何かを変えるたびに、自動で取る。新しい${40}個を残す。${S.lab.backup_dir ? `資料も含めて ${esc(S.lab.backup_dir)} にも写している。` : "同じパソコンの中だけにあるので、「研究所の設定」で別の置き場所も決めておくと安心。"}</p></div>${btn("今すぐ取る", "backup")}</div><ul class="list log">${S.backups.slice(0, 10).map((b) => `<li><span class="grow">${esc(b.name.replace(/^(\d{4})(\d\d)(\d\d)-(\d\d)(\d\d).*/, "$1年$2月$3日 $4時$5分"))}</span>${btn("この時に戻す", "restore", { name: b.name })}</li>`).join("")}</ul></section>
      <p class="quiet">保存場所：${esc(S.folder)}　Kenkyujo ${S.version}</p>`;
  },
};
const STEP = { plan: "案", make: "作る", check: "確認", judge: "判定" };
const verdictMark = (v) => v ? `<span class="mark ${v === "合格" ? "good" : "warn"}">判定：${v}</span>` : "";
function planItem(p) {
  const steps = p.tasks.map(task), latest = {}; for (const t of steps) latest[t.step] = t;
  const state = (t) => t.status === "done" ? "done" : t.status === "problem" ? "bad" : t.blocked ? "" : Object.values(t.stages).some((s) => s[0] === "failed") || t.halt ? "bad" : Object.values(t.stages).every((s) => s[0] === "review") && t.assignees.length ? "ready" : Object.values(t.stages).some((s) => ["running", "copied", "working", "submitted", "sealed"].includes(s[0])) ? "live" : "next";
  const SAY = { done: "終わった", bad: "止まっている", ready: "あなたの確認待ち", live: "進行中", next: "次の番", "": "まだ" }, stopped = steps.find((t) => t.status === "open" && !t.blocked && t.halt), last = steps.at(-1);
  const can = p.state === "ready" && latest.make;
  return `<li><div class="grow"><h3>${esc(p.title)}</h3>
    <ol class="track">${Object.entries(latest).map(([k, t]) => `<li class="${state(t)}"><span>${STEP[k]}</span><small>${SAY[state(t)]}</small></li>`).join("")}</ol>
    <p class="quiet">${[p.round ? `直し${p.round}回` : "", p.state === "closed" ? "完成" : p.go ? `${S.auto.on && S.researchers.some((r) => r.auto) ? "自動で進む" : "答えが揃うと次へ進む"}${p.rounds ? `（直しは${p.rounds}回まで自動）` : ""}` : "1段ずつ進める", `${when(p.at)}に開始`].filter(Boolean).join("　")}</p>${p.verdict ? verdictMark(p.verdict) : ""}
    ${stopped ? `<div class="notice"><p>自動で進むのを止めた。${esc(stopped.halt)}</p><div class="row">${stopped.halt.includes("見せていない資料") ? btn("確かめて渡す", "packet", { r: Object.entries(stopped.stages).find(([, s]) => s[0] === "ready")?.[0] || stopped.assignees[0], t: stopped.id }) : btn("続きから進める", "goon", { id: p.id })}</div></div>` : ""}</div>
    ${p.result ? btn(p.state === "ready" ? "読んで決める" : "成果を見る", "report", { id: p.id }, p.state === "ready" && page === "plans" ? "main" : "") : ""}${menu([...(can ? [["直しに回す", "revise", { id: p.id }]] : []), ...(p.state === "closed" ? (latest.make ? [["もう一度直しに回す", "revise", { id: p.id }]] : []) : [p.go ? ["自動で進めるのをやめる", "goset", { id: p.id, on: "" }] : ["自動で進める", "goset", { id: p.id, on: "1" }], ...(steps.some((t) => Object.values(t.stages).some((s) => s[0] === "failed")) ? [["失敗した所から、もう一度進める", "goon", { id: p.id }]] : []), ["ここで終わりにする", "planclose", { id: p.id }]]), ["同じ形で新しい課題を作る", "plan", { copy: p.id }]], `「${esc(p.title)}」のほかの操作`)}</li>`;
}
function stock() {
  const f = filter.toLowerCase().split(/\s+/).filter(Boolean), list = S.materials.filter((m) => (showOld || !m.retired) && f.every((w) => `${m.name} ${m.kind} ${audience(m.audience)}`.toLowerCase().includes(w)));
  for (const id of picked) if (!list.some((m) => m.id === id)) picked.delete(id);
  const shown = list.sort((a, b) => b.required - a.required || byName(a, b)).slice(0, 300);
  return `${picked.size ? `<div class="bulk row"><strong>${picked.size}件を選択中</strong>${btn("まとめて設定する", "bulk", {}, "main")}${btn("選択を外す", "unpick")}</div>` : ""}
    ${list.length ? `<label class="check pickall"><input type="checkbox" id="pickall" ${picked.size === list.length ? "checked" : ""}><span>表示中の${list.length}件を全部選ぶ</span></label>
    <ul class="list">${shown.map((m) => { const v = m.versions.at(-1); return `<li class="${m.retired ? "off" : ""}"><input type="checkbox" class="tick" data-pick="${m.id}" aria-label="${esc(m.name)}を選ぶ" ${picked.has(m.id) ? "checked" : ""}><div class="grow"><button type="button" class="link" data-go="read" data-kind="material" data-id="${m.id}">${esc(m.name)}</button><p class="quiet">${m.kind}　見せる相手：${m.audience.length ? esc(audience(m.audience)) : "<strong>誰にも見せない</strong>"}　第${v.n}版${v.tokens === null ? "　手で添付" : `　約${num(v.tokens)}トークン`}</p></div>${m.required ? '<span class="mark info">必ず渡す</span>' : ""}${m.retired ? '<span class="mark">使わない</span>' : ""}${menu([["新しい版を入れる", "version", { id: m.id }], ["設定", "material", { id: m.id }]])}</li>`; }).join("")}</ul>${list.length > 300 ? `<p class="quiet">ほかに${list.length - 300}件ある。しぼると出てくる。</p>` : ""}` : empty("当てはまる資料はない。")}`;
}
function taskMain(t) {
  if (["done", "dropped"].includes(t.status)) return "";
  if (t.status === "problem") return btn("問題は解決した", "status", { id: t.id, s: "open" }, "main");
  if (t.blocked) return t.approval && S.approvals.find((a) => a.id === t.approval).status !== "approved" ? btn("承認を見る", "page", { to: "approvals" }) : "";
  const st = Object.entries(t.stages), at = (...k) => st.find(([, s]) => k.includes(s[0]));
  if (!st.length) return btn("担当を決める", "task", { id: t.id }, "main");
  if (st.every(([, s]) => s[0] === "review")) return btn("読んで決める", "review", { id: t.id }, "main");
  const kept = st.find(([k, s]) => s[0] === "failed" && t.held[k]); if (kept) return btn("止めた返事を見る", "held", { id: t.held[kept[0]], r: kept[0], t: t.id }, "main");
  const go = at("ready", "draft", "failed"); if (go) return btn(go[1][0] === "failed" ? "もう一度渡す" : `${nameOf(go[0])}に渡す`, "packet", { r: go[0], t: t.id }, "main");
  return at("copied", "working") ? btn("返事を取り込む", "take", {}, "main") : "";
}
function taskItem(t) {
  const closed = ["done", "dropped"].includes(t.status);
  return `<li class="${closed ? "off" : ""}"><div class="grow"><h3>${esc(t.title)}</h3>${t.status === "done" ? '<span class="mark good">終了</span> ' : t.status === "dropped" ? '<span class="mark">取りやめ</span> ' : ""}${t.blind ? `<span class="mark">独立した初見${t.sealed && t.submissions.length ? "・封印中" : t.opened ? "・途中で開封" : ""}</span> ${t.frozen ? '<span class="mark good">条件を固定済み</span>' : ""}` : ""}
    ${t.status === "problem" ? `<p class="error">${esc(t.note)}</p>` : ""}${t.blocked ? `<p class="quiet">${esc(t.blocked)}</p>` : t.status === "open" ? `${Object.values(t.stages).filter((s) => s[0] === "failed").map((s) => `<p class="error">${esc(s[1])}</p>`).join("")}<div class="who">${Object.entries(t.stages).map(([r, s]) => `<span><i class="dot ${s[0]}"></i>${esc(nameOf(r))}：${WORDS[s[0]]}</span>`).join("")}</div>` : ""}${t.due && !closed ? `<p class="quiet">期限：${esc(t.due)}</p>` : ""}</div>
    ${taskMain(t)}${menu(closed ? [...(t.submissions.length ? [["答えを読む", "review", { id: t.id }]] : []), ["再開する", "status", { id: t.id, s: "open" }], ["複製して新しい作業にする", "task", { copy: t.id }]]
      : [["内容を見る・直す", "task", { id: t.id }], ["複製して新しい作業にする", "task", { copy: t.id }], ...(t.blocked ? [] : t.assignees.filter((r) => !(t.sealed && t.stages[r]?.[0] === "sealed")).flatMap((r) => [[`${nameOf(r)}に渡す`, "packet", { r, t: t.id }], [`${nameOf(r)}の返事を手で入れる`, "submit", { t: t.id, r }]])),
        ...(t.submissions.length && !t.sealed ? [["答えを読む", "review", { id: t.id }]] : []), ...(t.sealed && t.submissions.length ? [["封印を今開ける", "open_early", { id: t.id }]] : []), ...(t.blocked || t.sealed ? [] : [["終わりにする", "status", { id: t.id, s: "done" }]]), ["問題を書く", "trouble", { id: t.id }], ["取りやめる", "drop", { id: t.id }]], `「${esc(t.title)}」のほかの操作`)}</li>`;
}

/* ---------- dialogs ---------- */
const dialog = $("#dialog");
function show(html, wide) { dialog.className = wide === "full" ? "full" : wide ? "wide" : ""; dialog.innerHTML = html; if (!dialog.open) dialog.showModal(); }
const sheet = (title, intro, inside, foot, tag = "div") => `<${tag} class="sheet" ${tag === "form" ? 'method="dialog" novalidate' : ""}><header><h2>${esc(title)}</h2>${intro ? `<p class="quiet">${esc(intro)}</p>` : ""}</header><div class="in">${inside}</div><footer><p class="error" role="alert"></p>${foot}</footer></${tag}>`;
function field(f) {
  const id = "f-" + f.name, tip = f.tip ? `<p class="quiet">${esc(f.tip)}</p>` : "", v = f.value ?? "";
  if (f.type === "html") return f.html;
  if (f.type === "check") return `<label class="check"><input type="checkbox" name="${f.name}" ${v ? "checked" : ""}><span>${esc(f.label)}${tip}</span></label>`;
  if (f.type === "many") return `<div class="field"><span class="label">${esc(f.label)}</span>${tip}<div class="options" data-many="${f.name}">${f.options.map(([k, l]) => `<label class="check"><input type="checkbox" value="${esc(k)}" ${v.includes(k) ? "checked" : ""}><span>${esc(l)}</span></label>`).join("") || '<p class="quiet">まだ選べるものがない。</p>'}</div></div>`;
  if (f.type === "audience") return `<div class="field"><span class="label">見せる相手</span>${tip}<div class="options" data-audience="${f.name}"><label class="check"><input type="checkbox" value="all" ${v === "all" ? "checked" : ""}><span>全員（これから登録する研究員も含む）</span></label>${S.researchers.map((r) => `<label class="check"><input type="checkbox" value="${r.id}" ${v !== "all" && v.includes(r.id) ? "checked" : ""}><span>${esc(r.name)}</span></label>`).join("")}</div></div>`;
  const input = f.type === "area" ? `<textarea id="${id}" name="${f.name}" ${f.rows ? `rows="${f.rows}"` : ""}>${esc(v)}</textarea>`
    : f.type === "select" ? `<select id="${id}" name="${f.name}">${f.options.map((o) => { const [k, l] = Array.isArray(o) ? o : [o, o]; return `<option value="${esc(k)}" ${k === v ? "selected" : ""}>${esc(l)}</option>`; }).join("")}</select>`
    : f.type === "file" ? `<input id="${id}" name="${f.name}" type="file" ${f.multiple ? "multiple" : ""} ${f.folder ? "webkitdirectory" : ""}>`
    : `<input id="${id}" name="${f.name}" type="${f.type || "text"}" value="${esc(v)}" ${f.list ? `list="${id}-l"` : ""} autocomplete="off">${f.list ? `<datalist id="${id}-l">${f.list.map((x) => `<option value="${esc(x)}">`).join("")}</datalist>` : ""}`;
  return `<div class="field"><label for="${id}">${esc(f.label)}</label>${tip}${input}</div>`;
}
function values(form) {
  const out = {};
  for (const e of form.elements) if (e.name) out[e.name] = e.type === "checkbox" ? e.checked : e.type === "file" ? [...e.files] : e.value;
  for (const m of $$("[data-many]", form)) out[m.dataset.many] = $$(":checked", m).map((x) => x.value);
  for (const m of $$("[data-audience]", form)) { const v = $$(":checked", m).map((x) => x.value); out[m.dataset.audience] = v.includes("all") ? "all" : v; }
  return out;
}
/* A form. With `keep`, what is typed survives closing the window or the browser. */
function ask(title, fields, label, done, { intro = "", keep = "" } = {}) {
  const key = keep && `${S.lab.id}:${keep}`, draft = key && store.get(key);
  if (draft) for (const f of fields) if (f.name in draft && f.type !== "file") f.value = draft[f.name];
  show(sheet(title, intro, (draft ? `<div class="notice calm"><div class="head"><p>書きかけを戻した。</p><button type="button" class="b" id="forget">消して最初から</button></div></div>` : "") + fields.map(field).join(""), btn("やめる", "close") + `<button class="b main">${esc(label)}</button>`, "form"));
  const form = $("form", dialog), go = $("footer .main", form), error = $(".error[role]", form);
  if (draft) $("#forget").onclick = () => { store.set(key, null); dialog.close(); };
  if (key) form.addEventListener("input", () => { const v = values(form); for (const f of fields) if (f.type === "file") delete v[f.name]; store.set(key, v); });
  form.onsubmit = async (e) => {
    e.preventDefault(); if (go.disabled) return;
    go.disabled = true; error.textContent = "";
    try { const stay = await done(values(form), (t) => { error.textContent = t; }); if (key) store.set(key, null); if (!stay) dialog.close(); } catch (err) { error.textContent = err.message; go.disabled = false; }
  };
  return form;
}
const base64 = (file) => new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(r.result.slice(r.result.indexOf(",") + 1)); r.onerror = () => no(new Error(`${file.name}を読めなかった。`)); r.readAsDataURL(file); });
async function copy(text) { try { await navigator.clipboard.writeText(text); return true; } catch { return false; } }
function save(bits, name, type) { const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([bits], { type })); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000); }

function packetDialog(r0, t0, mode0) {
  const who = S.researchers.filter((r) => !r.paused);
  if (!who.length) return toast("先に研究員を登録してください。");
  const st = { researcher: r0 || who[0].id, task: t0 || "", mode: mode0 || null, note: "", pick: null };
  const tasksOf = () => S.tasks.filter((t) => t.status === "open" && t.assignees.includes(st.researcher) && !t.blocked);
  let turn = 0, warned = false, view, sieve = "";
  show(sheet("資料を渡す", "この研究員に見せてよい物だけで、AIに渡す文を作る。", '<div class="two"><div id="p-form"></div><div id="p-out"></div></div>', btn("やめる", "close") + '<button type="button" class="b" id="p-only">コピーだけする</button><button type="button" class="b main" id="p-go">コピーしてチャットを開く</button>'), true);
  const form = $("#p-form"), out = $("#p-out"), go = $("#p-go"), only = $("#p-only"), error = $(".error[role]", dialog);
  const body = () => ({ ...st, task: st.task || null, mode: st.mode === "auto" ? "new" : st.mode });
  function controls() {
    const r = person(st.researcher), blind = st.task && task(st.task).blind, can = S.auto.on && r.auto && st.task;
    if (!st.mode || (st.mode === "auto" && !can)) st.mode = can ? "auto" : r.chat;
    const auto = can ? [["auto", `${TOOLS[r.auto]}で自動で送る`]] : [];
    form.innerHTML = [field({ name: "researcher", label: "渡す相手", type: "select", value: st.researcher, options: who.map((x) => [x.id, x.name]) }),
      field({ name: "task", label: "作業", type: "select", value: st.task, options: [["", "引き継ぎだけする"], ...tasksOf().map((t) => [t.id, t.title])] }),
      blind ? (can ? field({ name: "mode", label: "渡し方", type: "select", value: st.mode === "auto" ? "auto" : "new", options: [...auto, ["new", "新しいチャットに自分で貼る"]] }) : "") + '<p class="quiet">独立した初見なので、まっさらな状態のAIに渡す。最初に渡した時の依頼と資料の版で、全員分を固定する。</p>'
        : field({ name: "mode", label: can ? "渡し方" : "貼る先", type: "select", value: st.mode, options: [...auto, ["new", "新しいチャット（全部渡す）"], ...(r.chat === "continue" ? [["continue", "前と同じチャット（変わった所だけ）"]] : [])] }) + field({ name: "note", label: "ひとこと（なくてもよい）", type: "area", value: st.note })].join("");
    if (st.mode === "auto") { form.insertAdjacentHTML("beforeend", '<div id="money"></div>'); money([r.auto]); go.hidden = false; only.hidden = true; return; }
    only.hidden = false; go.hidden = !chatOf(r); only.classList.toggle("main", go.hidden); only.textContent = go.hidden ? "コピーする" : "コピーだけする";
  }
  const lock = (on) => { go.disabled = only.disabled = on; };
  async function preview(quiet) {
    const mine = ++turn; error.textContent = ""; if (!quiet) lock(true);
    try {
      const b = await call("/api/preview", body()); if (mine !== turn) return;
      view = b; const c = b.counts; warned = b.warnings.length > 0 || b.leaks.length > 0;
      const words = sieve.toLowerCase().split(/\s+/).filter(Boolean), listed = b.materials.filter((m) => words.every((w) => m.name.toLowerCase().includes(w))).sort((x, y) => y.on - x.on || byName(x, y));
      out.innerHTML = `<p><strong>約${num(c.total)}トークン</strong>${c.full > c.sent ? ` <span class="quiet">見せてよい資料は約${num(c.full)}。そのうち約${num(c.sent)}だけを渡す。</span>` : ""}</p>
        ${b.leaks.map((x) => `<div class="notice"><h3>見せていない資料が、答えに混ざっているかもしれない</h3><p>「${esc(x.title)}」の答え（${esc(x.by)}）は、${esc(person(st.researcher).name)}に見せていない物を読んで書かれている。</p><ul>${x.hidden.map((h) => `<li><strong>${esc(h.name)}</strong>：${h.quote ? `同じ文が見つかった「${esc(h.quote)}…」` : "同じ文は見つからない（言い換えは分からない）"}</li>`).join("")}</ul><details><summary>その答えを読む</summary><pre class="cap" data-answer="${x.answer}" tabindex="0">開いています。</pre></details></div>`).join("")}
        ${b.warnings.length ? `<div class="notice"><h3>確かめること</h3><ul>${b.warnings.map((w) => `<li>${esc(w)}</li>`).join("")}</ul></div>` : ""}
        ${b.trimmed ? '<div class="notice calm"><p>資料が多いので、必ず渡す物だけを入れた。要る物に印をつけると、この作業では次から覚えている。</p></div>' : ""}
        ${b.answers ? `<p>前の作業の答えを${b.answers}件、一緒に渡す。</p>` : ""}
        ${b.materials.length > 12 ? `<input type="search" id="p-sieve" value="${esc(sieve)}" placeholder="${b.materials.length}件から名前でしぼる" aria-label="資料を名前でしぼる" autocomplete="off">` : ""}<ul class="pick">${listed.slice(0, 200).map((m) => `<li><label class="check"><input type="checkbox" data-m="${m.id}" ${m.on ? "checked" : ""} ${m.required || b.blind ? "disabled" : ""}><span>${esc(m.name)}</span></label><span class="quiet">${esc(m.how)}</span></li>`).join("") || `<li>${sieve ? "当てはまる資料はない。" : "渡す資料はない。"}</li>`}</ul>
        <p class="quiet">${b.hidden ? `権限外の${b.hidden}件は入れていない。` : ""}長さは目安。AIごとに数え方が違う。${b.attach ? `${b.attach}件は文章ではないので、自分で添付する。` : ""}</p>`;
      go.textContent = st.mode === "auto" ? (warned ? "このまま自動で送る" : "自動で送る") : warned ? "このままコピーして開く" : "コピーしてチャットを開く"; lock(false);
      if (st.mode === "auto" && b.attach) { go.disabled = true; error.textContent = "文章ではない資料は、自動では渡せない。渡し方を変えて、自分で添付してください。"; }
    } catch (e) { if (mine === turn) { out.innerHTML = ""; error.textContent = e.message; } }
  }
  form.addEventListener("change", (e) => {
    const { name, value } = e.target; if (name === "note") return; st[name] = value;
    if (name === "researcher") { st.mode = null; if (!tasksOf().some((t) => t.id === st.task)) st.task = ""; }
    if (name === "task") st.mode = null; if (name !== "mode") st.pick = null; controls();
    preview();
  });
  out.addEventListener("toggle", async (e) => { const p = $("[data-answer]", e.target); if (p && e.target.open) p.textContent = (await call(`/api/text?kind=submission&id=${p.dataset.answer}`)).text; }, true);
  let typing; form.addEventListener("input", (e) => { if (e.target.name === "note") { st.note = e.target.value; clearTimeout(typing); typing = setTimeout(() => dialog.contains(form) && preview(true), 500); } });
  out.addEventListener("change", (e) => { if (e.target.dataset.m) { const set = new Set(view.materials.filter((m) => m.on).map((m) => m.id)); e.target.checked ? set.add(e.target.dataset.m) : set.delete(e.target.dataset.m); st.pick = [...set]; preview(); } });
  const sift = async (e) => { if (e.target.id !== "p-sieve" || e.isComposing) return; sieve = e.target.value; const at = e.target.selectionStart; await preview(true); const box = $("#p-sieve"); if (box) { box.focus(); box.setSelectionRange(at, at); } };
  out.addEventListener("input", sift); out.addEventListener("compositionend", sift);
  const finish = async (open) => {
    lock(true); clearTimeout(typing); turn++;
    try {
      if (st.mode === "auto") {
        if (!S.lab.auto_ok[person(st.researcher).auto]) return GO.autosetup();
        await call("/api/auto/send", { items: [{ ...body(), accept: warned }] }); dialog.close(); await refresh();
        return toast("送った。返事が来たら自動で保存する。");
      }
      const p = await call("/api/do/packet", { ...body(), accept: warned }), r = person(st.researcher), url = chatOf(r);
      const ok = await copy(p.text); if (ok) await call("/api/do/packet_status", { id: p.id, status: "copied" });
      const tab = ok && open && url ? window.open(url, "_blank", "noopener") : null; void tab;
      await refresh(); after(p, r, ok, url, st.task);
    } catch (e) { error.textContent = e.message; lock(false); }
  };
  go.onclick = () => finish(true); only.onclick = () => finish(false);
  controls(); preview();
}
function after(p, r, ok, url, t) {
  show(sheet(ok ? "コピーした" : "コピーできなかった", "", `${ok ? `<ol class="steps"><li>${esc(r.name)}（${esc(r.ai || "AI")}）のチャットに貼って送る</li><li>返事を全部コピーする</li><li>${t ? "ここに戻って「返事を取り込む」を押す" : "返事に受領番号があれば「届いたのを確かめた」を押す"}</li></ol>` : '<p>下の文を選んでコピーし、そのあと「コピーした」を押してください。</p>'}
    <details ${ok ? "" : "open"}><summary>渡す文を見る</summary><pre class="cap" tabindex="0"></pre></details>`,
    `${btn("閉じる", "close")}<button type="button" class="b" id="a-save">ファイルで保存</button>${ok ? "" : '<button type="button" class="b main" id="a-ok">コピーした</button>'}${ok ? (t ? btn("返事を取り込む", "take", {}, "main") : btn("届いたのを確かめた", "arrived", { id: p.id }, "main")) : ""}`));
  $("pre", dialog).textContent = p.text;
  $("#a-save").onclick = () => save(p.text, `${p.id}.md`, "text/markdown");
  if (!ok) $("#a-ok").onclick = attempt(async () => { await act("packet_status", { id: p.id, status: "copied" }); after(p, r, true, url, t); });
}
const told = (r) => toast(r.sealed ? `${nameOf(r.researcher)}の初見を固定して、封印した。` : `${nameOf(r.researcher)}の答えを保存した。${r.receipt ? "" : "受領番号がないので、最後まで読めたかは未確認。"}`);
/* After an answer has come in, open what this question needs next, so the owner never has to look for the button. */
function nextUp(planId) {
  const q = planId && S.queue.find((x) => x.plan === planId && (x.kind === "packet" ? !x.auto : x.kind === "review" && S.plans.find((p) => p.id === planId)?.state === "ready"));
  if (!q) return false;
  if (q.kind === "packet") packetDialog(q.researcher, q.id); else report(planId);
  return true;
}
async function take() {
  let text = "";
  try { text = await navigator.clipboard.readText(); } catch { /* not allowed: ask for a paste */ }
  if (/P\d+\s*[-‐‑−－ー–]\s*[0-9A-F]{6}/i.test(text)) {
    try { const r = await act("submit", { text }); if (dialog.open) dialog.close(); told(r); return nextUp(task(r.task)?.plan); } catch (e) { return submitForm(null, null, "", e.message); }
  }
  const lone = waitingList(), usable = text.trim().length > 20 && !text.includes("## 返事の書き方");
  submitForm(null, null, usable ? text : "", usable ? "受領番号が見つからない。AIの返事で合っているかと、入れ先を確かめてください。" : "", usable && lone.length === 1 ? lone[0][0] : "");
}
const waitingList = () => S.tasks.filter((x) => x.status === "open").flatMap((x) => Object.entries(x.stages).filter(([, s]) => ["copied", "working"].includes(s[0])).map(([p]) => [`${x.id} ${p}`, `${nameOf(p)}「${x.title}」`]));
function submitForm(t, r, text = "", trouble = "", to = "") {
  const waiting = waitingList();
  const blind = t && task(t).blind;
  ask(t ? `${nameOf(r)}の返事` : "返事を取り込む", [{ name: "text", label: "AIの返事", type: "area", rows: 9, value: text, tip: "受領番号（P12-3AF09C のような文字）が入っていれば、誰のどの作業かは自動で決まる。" }, ...(t ? [] : [{ name: "to", label: "番号がないときの入れ先", type: "select", value: to, options: [["", "受領番号で決める"], ...waiting] }])], "保存する", async (v) => {
    const [a, b] = t ? [t, r] : v.to ? v.to.split(" ") : [];
    const r = await act("submit", a ? { text: v.text, task: a, researcher: b } : { text: v.text }); told(r); return nextUp(task(r.task)?.plan);
  }, { keep: `reply:${t || ""}:${r || ""}`, intro: blind ? "保存すると初見として固定され、差し替えられない。全員が揃うまで中身は開かない。" : "" });
  if (trouble) $(".error[role]", dialog).textContent = trouble;
}
/* ---------- reading answers ---------- */
const KINDEXT = { python: "py", py: "py", javascript: "js", js: "js", typescript: "ts", ts: "ts", html: "html", css: "css", json: "json", csv: "csv", bash: "sh", sh: "sh", powershell: "ps1", bat: "bat", sql: "sql", java: "java", c: "c", cpp: "cpp", go: "go", rust: "rs", ruby: "rb", yaml: "yml", yml: "yml", xml: "xml", markdown: "md", md: "md" };
const bodyOf = (text) => text.replace(/^\s*[*`#]*\s*P\d+\s*[-‐‑−－ー–]\s*[0-9A-F]{6}[*`]*[ \t　]*(\n|$)/i, "").replace(/\n[ \t　>*_`#「【]*作業状態[ \t　]*[:：][ \t　]*完了[ \t　*_`」】。.]*\s*$/, "").trim();
/* The file name an AI wrote just above a code block, if it looks like one. */
const nameNear = (box, n) => { const before = box.previousElementSibling?.textContent.trim().split("\n").pop() || "", m = before.match(/([\w\-ぁ-んァ-ヶ一-龠]+\.[A-Za-z0-9]{1,5})\s*[`」:：]*$/); return m ? m[1] : `code-${n + 1}.${KINDEXT[(box.dataset.lang || "").toLowerCase()] || "txt"}`; };
function dress(root) {
  $$(".code", root).forEach((box, n) => {
    const bar = document.createElement("div"), name = nameNear(box, n); bar.className = "codebar";
    bar.innerHTML = `<span class="quiet">${esc(name)}</span><button type="button" class="b" data-c="copy">コピー</button><button type="button" class="b" data-c="save">ファイルにする</button>`;
    bar.onclick = async (e) => { const c = e.target.dataset?.c, text = $("code", box).textContent; if (c === "copy") e.target.textContent = await copy(text) ? "コピーした" : "選んでコピーして"; if (c === "save") save(text + "\n", name, "text/plain"); };
    box.prepend(bar);
  });
}
const answerHead = (x) => `<div class="head"><div><h3>${esc(nameOf(x.researcher))}</h3><p class="quiet">${when(x.at)}　${esc(x.ai)}</p></div><div class="row">${verdictMark(x.verdict)}<span class="mark ${x.receipt === "auto" ? "good" : "warn"}">${x.receipt === "auto" ? "受領を自動確認" : !x.receipt && x.auto ? "受領番号なし" : x.receipt === "self" ? "受領は本人申告" : "受領は未確認"}</span>`;
async function review(id) {
  const t = task(id), done = ["done", "dropped"].includes(t.status), rows = [], plan = t.plan && S.plans.find((p) => p.id === t.plan);
  for (const x of t.submissions) rows.push([x, (await call(`/api/text?kind=submission&id=${x.id}`)).text]);
  const who = [...new Set(rows.map(([x]) => x.researcher))], latest = who.map((r) => rows.filter(([x]) => x.researcher === r).at(-1)), older = rows.filter((r) => !latest.includes(r));
  const card = ([x], i) => `<section>${answerHead(x)}${x.independent ? `<span class="mark ${x.even ? "good" : "warn"}">${x.even ? "同じ条件の初見" : "独立した初見（見せた資料に違いあり）"}</span>` : t.blind ? `<span class="mark warn">${x.legacy ? "条件の一致は未確認（旧版の記録）" : "独立した初見ではない"}</span>` : ""}${btn("資料にする", "promote", { id: x.id })}</div></div><div class="doc" tabindex="0" data-i="${i}"></div></section>`;
  show(sheet(t.title, "", `<details class="asked"><summary>頼んだこと</summary><pre></pre></details>` + (latest.length ? `<div class="${latest.length > 1 ? "side" : ""}">${latest.map(card).join("")}</div>` : "<p>まだ答えがない。</p>") + (older.length ? `<details><summary>前の答え（${older.length}）</summary>${older.map((r, i) => card(r, latest.length + i)).join("")}</details>` : ""),
    btn("閉じる", "close") + (done ? "" : t.assignees.length === 1 ? btn("もう一度頼む", "packet", { r: t.assignees[0], t: id }) : "") + (plan && plan.state === "ready" && t.step === "judge" ? btn("直しに回す", "revise", { id: plan.id }) : "") + (done || t.sealed ? "" : btn("これで終わりにする", "status", { id, s: "done" }, "main"))), latest.length > 1 ? "full" : true);
  $(".asked pre", dialog).textContent = t.request;
  [...latest, ...older].forEach(([, text], i) => { const box = $(`.doc[data-i="${i}"]`, dialog); box.innerHTML = MD.render(bodyOf(text)); dress(box); });
}
/* Everything one question produced, in one page. */
async function gather(p) {
  const steps = p.tasks.map(task), parts = [];
  for (const t of steps) for (const x of t.submissions) if (!t.sealed) parts.push({ t, x, text: bodyOf((await call(`/api/text?kind=submission&id=${x.id}`)).text) });
  const main = parts.filter((q) => q.t.id === p.result), final = [...new Set(main.map((q) => q.x.researcher))].map((r) => main.filter((q) => q.x.researcher === r).at(-1));
  const judge = parts.filter((q) => q.t.step === "judge").at(-1);
  return { parts, final, judge: judge && !final.includes(judge) ? judge : null };
}
const byline = (q) => `${nameOf(q.x.researcher)}、${q.x.ai || "AI未設定"}、${when(q.x.at)}`;
function reportMd(p, g) {
  const out = [`# ${p.title}`, p.request && `## 頼んだこと\n\n${p.request}`, ...g.final.map((q) => `## 成果\n\n（${byline(q)}）\n\n${q.text}`), g.judge && `## 判定\n\n（${byline(g.judge)}）\n\n${g.judge.text}`, `## ここまでの過程`, ...g.parts.filter((q) => !g.final.includes(q) && q !== g.judge).map((q) => `### ${q.t.title}\n\n（${byline(q)}）\n\n${q.text}`), "---\n\nAIが書いた内容を含む。大事なことは、元の資料で確かめてください。"];
  return out.filter(Boolean).join("\n\n") + "\n";
}
const PAPER = `body{font-family:"BIZ UDPGothic","Hiragino Sans","Noto Sans JP","Yu Gothic UI",sans-serif;line-height:1.8;color:#14243a;max-width:46rem;margin:2.5rem auto;padding:0 1.2rem}h1{font-size:1.7rem;line-height:1.4}h2{font-size:1.3rem;margin-top:2.4em;border-bottom:2px solid #1b3a63;padding-bottom:.2em}h3,h4,h5,h6{font-size:1.05rem;margin-top:1.6em}p,li,td,th{overflow-wrap:anywhere}table{border-collapse:collapse;margin:1em 0}td,th{border:1px solid #b9c4cf;padding:.35em .7em;text-align:left;vertical-align:top}th{background:#eef2f6}.end{text-align:right}.mid{text-align:center}pre{background:#f4f6f8;border:1px solid #dfe5ea;border-radius:6px;padding:.8em;white-space:pre-wrap;overflow-wrap:anywhere;font-size:.88rem}code{font-family:Consolas,Menlo,monospace}blockquote{margin:1em 0;padding-left:1em;border-left:4px solid #b9c4cf;color:#566676}.by{color:#566676;font-size:.86rem}details{border-top:1px solid #dfe5ea;padding:.6em 0}summary{cursor:pointer;font-weight:700}.ok{color:#1c7a4c}.ng{color:#8f5a00}@media print{body{margin:0;max-width:none}h2{break-after:avoid}pre,table{break-inside:avoid}}`;
function reportHtml(p, g) {
  const one = (q) => `<p class="by">${esc(byline(q))}</p>${MD.render(q.text)}`, rest = g.parts.filter((q) => !g.final.includes(q) && q !== g.judge);
  return `<!doctype html><html lang="ja"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${esc(p.title)}</title><style>${PAPER}</style></head><body><h1>${esc(p.title)}</h1>${p.verdict ? `<p class="${p.verdict === "合格" ? "ok" : "ng"}"><strong>最後の判定：${p.verdict}</strong>${p.round ? `（直し${p.round}回）` : ""}</p>` : ""}${p.request ? `<h2>頼んだこと</h2>${MD.render(p.request)}` : ""}${g.final.map((q) => `<h2>成果</h2>${one(q)}`).join("")}${g.judge ? `<h2>判定</h2>${one(g.judge)}` : ""}${rest.length ? `<h2>ここまでの過程</h2>${rest.map((q) => `<details><summary>${esc(q.t.title)}</summary>${one(q)}</details>`).join("")}` : ""}<hr><p class="by">AIが書いた内容を含む。大事なことは、元の資料で確かめてください。　Kenkyujo ${S.version}で作成</p></body></html>`;
}
async function report(id) {
  const p = S.plans.find((x) => x.id === id), g = await gather(p), rest = g.parts.filter((q) => !g.final.includes(q) && q !== g.judge), all = [...g.final, ...(g.judge ? [g.judge] : []), ...rest];
  const box = (q) => `<p class="quiet">${esc(byline(q))}</p><div class="doc" data-i="${all.indexOf(q)}"></div>`, make = p.tasks.map(task).some((t) => t.step === "make");
  show(sheet(p.title, "", `${p.verdict ? `<p>${verdictMark(p.verdict)}${p.round ? ` <span class="quiet">直し${p.round}回</span>` : ""}</p>` : ""}<div class="${g.judge && g.final.length ? "judged" : ""}"><section><h3>成果</h3>${g.final.map(box).join("") || "<p>まだない。</p>"}</section>${g.judge ? `<section><h3>判定</h3>${box(g.judge)}</section>` : ""}</div>${rest.length ? `<section><h3>ここまでの過程</h3>${rest.map((q) => `<details><summary>${esc(q.t.title)}　<span class="quiet">${esc(nameOf(q.x.researcher))}</span></summary>${box(q)}</details>`).join("")}</section>` : ""}`,
    btn("閉じる", "close") + `<details class="menu up"><summary class="b">保存する</summary><div><button type="button" data-r="html">報告書（ブラウザで開ける）</button><button type="button" data-r="md">文章（.md）</button><button type="button" data-r="make">成果の文だけ（.md）</button><button type="button" data-r="copy">成果の文をコピー</button></div></details>` + (p.state === "ready" ? (make ? btn("直しに回す", "revise", { id }) : "") + btn("これで完成にする", "planclose", { id, ok: "1" }, "main") : "")), "full");
  $$(".doc", dialog).forEach((d) => { d.innerHTML = MD.render(all[d.dataset.i].text); dress(d); });
  const file = p.title.replace(/[\\/:*?"<>|\s]+/g, "_").slice(0, 60), text = g.final.map((q) => q.text).join("\n\n---\n\n");
  $$("[data-r]", dialog).forEach((b) => { b.onclick = async () => { const k = b.dataset.r; if (k === "html") save(reportHtml(p, g), `${file}.html`, "text/html"); if (k === "md") save(reportMd(p, g), `${file}.md`, "text/markdown"); if (k === "make") save(text + "\n", `${file}-成果.md`, "text/markdown"); if (k === "copy") toast(await copy(text) ? "成果の文をコピーした。" : "コピーできなかった。文を選んでコピーしてください。"); }; });
}

const people = () => S.researchers.map((r) => [r.id, r.name]);
const GO = {
  close: () => dialog.close(),
  page: (d) => { page = d.to; showOld = false; found = null; picked.clear(); filter = ""; if ($("#q")) $("#q").value = ""; draw(); $("#main").focus(); scrollTo(0, 0); },
  old: () => { showOld = !showOld; draw(); },
  unfind: () => { found = null; $("#q").value = ""; draw(); },
  undo: async () => { const what = S.undo; await act("undo"); toast(`「${what}」を取り消した。`); },
  open: async (d) => { if (d.kind === "material" || d.kind === "submission") return GO.read(d); GO.page({ to: { memory: "memory", task: "tasks", approval: "approvals" }[d.kind] }); if (d.kind === "task") GO.task({ id: d.id }); if (d.kind === "memory") GO.memory({ id: d.id }); },
  begin: () => ask("研究所をつくる", [{ name: "name", label: "研究所の名前", tip: "例：わたしの研究所。あとで変えられる。" }, { name: "owner", label: "あなたの呼び名（なくてもよい）" }, { name: "goal", label: "今の目標（なくてもよい）" },
    { name: "ais", label: "使っているAI", type: "many", value: [], tip: "無料のものでもよい。2つ以上あると、互いの見落としを見つけやすい。1つだけでも、役ごとに新しいチャットに分けて使える。", options: [["ChatGPT", "ChatGPT"], ["Claude", "Claude"], ["Gemini", "Gemini"], ...(S.auto.on ? [["Codex", "Codex"]] : [])] }], "つくる", async (v) => {
    const a = v.ais, at = (i) => a[i % a.length];
    await act("setup", v);
    if (a.length) for (const [name, ai, duty] of [["作る役", at(0), "成果物を作る"], ["確認役", at(1), "弱点と間違いを探す"], ["別の確認役", at(2), "弱点と間違いを、別の目で探す"], ["作戦役", at(a.length > 3 ? 3 : 1), "進め方を考え、最後に判定する"]]) await act("researcher", { name, ai, duty });
    toast(a.length === 1 ? "研究所ができた。同じAIどうしは同じ見落としをしやすいので、大事なことは自分でも確かめてください。" : "研究所ができた。");
  }),
  setup: () => ask("研究所の設定", [{ name: "name", label: "名前", value: S.lab.name }, { name: "owner", label: "あなたの呼び名", value: S.lab.owner }, { name: "goal", label: "今の目標", value: S.lab.goal }, { name: "phase", label: "今の段階", value: S.lab.phase, tip: "例：予備実験、探索01" }, { name: "theme", label: "画面の明るさ（このブラウザだけ）", type: "select", value: store.get("theme") || "auto", options: [["auto", "パソコンに合わせる"], ["light", "明るい"], ["dark", "暗い"]] }, { name: "backup_dir", label: "控えのもう1つの置き場所（なくてもよい）", value: S.lab.backup_dir, tip: "外付けディスクなど、別の場所のフォルダ。資料も含めて写す。例：D:\\控え" }], "保存する", async (v) => { store.set("theme", v.theme); theme(); await act("setup", v); toast("保存した。", true); }),
  demo: async () => { await act("demo"); toast("見本を開いた。"); },
  leave: () => ask("見本を片づける", [], "片づけて始める", async () => { page = "home"; await act("leave_demo"); $("#top").innerHTML = ""; draw(); }, { intro: "見本のデータは、となりのフォルダに残る。そのあと、空の研究所から始まる。" }),
  autostop: async (d) => { const r = await call("/api/auto/stop", { id: d.id }); await refresh(); toast(r.stopped ? "中止した。送ったあとの分は、プランの枠を少し使っている。" : "もう終わっていた。"); setTimeout(() => refresh().catch(() => {}), 1200); },
  who: async () => {
    const w = await call("/api/who", {}), draw = (q) => { const words = q.toLowerCase().split(/\s+/).filter(Boolean), rows = w.rows.filter((r) => words.every((x) => `${r.name} ${r.kind}`.toLowerCase().includes(x)));
      $("#who").innerHTML = rows.length ? `<table class="who-table"><thead><tr><th>資料と研究記憶</th>${w.people.map((p) => `<th>${esc(p.name)}<small>${esc(p.ai)}</small></th>`).join("")}</tr></thead><tbody>${rows.slice(0, 400).map((r) => `<tr><th>${esc(r.name)}<small>${esc(r.kind)}${r.must ? "、必ず渡す" : ""}</small></th>${w.people.map((p) => r.sees.includes(p.id) ? '<td class="yes">見せる</td>' : '<td class="no">見せない</td>').join("")}</tr>`).join("")}</tbody></table>${rows.length > 400 ? `<p class="quiet">ほか${rows.length - 400}件。名前でしぼってください。</p>` : ""}` : "<p>当てはまる物はない。</p>"; };
    show(sheet("誰に何が渡るか", "「見せない」物は、名前も渡らない。", `<input type="search" id="who-q" placeholder="名前や種類でしぼる" aria-label="名前や種類でしぼる" autocomplete="off"><div class="table" id="who" tabindex="0"></div><p class="quiet">前の作業の答えに、見せない資料の中身が混ざるおそれがある時は、渡す前に別に知らせる。</p>`, btn("閉じる", "close", {}, "main")), "full");
    $("#who-q").addEventListener("input", (e) => draw(e.target.value)); draw("");
  },
  autoall: () => {
    const list = autoReady(), missing = [...new Set(list.map((q) => q.auto))].filter((t) => !S.lab.auto_ok[t]); if (missing.length) return GO.autosetup();
    ask("自動で送る", [{ type: "html", name: "", html: `<div id="money"></div><ul class="list">${list.map((q) => `<li><div class="grow"><strong>${esc(q.title)}</strong><br><span class="quiet">${esc(nameOf(q.researcher))}　${TOOLS[q.auto]}</span><div class="gives quiet" data-r="${q.researcher}" data-t="${q.id}">渡る資料を調べている…</div></div>${btn("中身を見る", "packet", { r: q.researcher, t: q.id })}</li>`).join("")}</ul><p class="quiet">見せてよい資料と依頼が、${[...new Set(list.map((q) => q.auto === "codex" ? "OpenAI" : "Anthropic"))].join("と")}へ送られる。使うのは定額プランの枠だけ。1件ごとに確かめて、追加のお金がかかりうる時は送らない。今日は${S.auto_today}回（上限${S.lab.auto_limit}回）。</p>` }], `${list.length}件を送る`, async () => {
      const r = await call("/api/auto/send", { items: list.map((q) => ({ researcher: q.researcher, task: q.id })) }); await refresh();
      if (!r.skipped.length) return void toast(`${r.sent.length}件を送り始めた。`);
      show(sheet(`${r.sent.length}件を送り始めた`, "", `<h3>送らなかった${r.skipped.length}件</h3><ul class="pick">${r.skipped.map((s) => `<li><span>${esc(task(s.task)?.title)}（${esc(nameOf(s.researcher))}）</span><span class="quiet">${esc(s.why)}</span></li>`).join("")}</ul>`, btn("閉じる", "close", {}, "main"))); return true;
    });
    money([...new Set(list.map((q) => q.auto))]);
    (async () => { for (const box of $$(".gives", dialog)) { let t; try { const b = await call("/api/preview", { researcher: box.dataset.r, task: box.dataset.t, mode: "new" }), on = b.materials.filter((m) => m.on).map((m) => m.name); t = `渡る資料：${on.length ? `${on.slice(0, 4).join("、")}${on.length > 4 ? `、ほか${on.length - 4}件` : ""}` : "なし"}${b.answers ? `　前の答え：${b.answers}件` : ""}　約${num(b.counts.total)}トークン${b.warnings.length || b.leaks.length ? "　確かめることがあるので、まとめては送らない" : ""}`; } catch (e) { t = e.message; } if (!dialog.contains(box)) return; box.textContent = t; } })();
  },
  autosetup: () => {
    const win = S.auto.windows, INFO = {
      codex: { install: win ? 'powershell -ExecutionPolicy ByPass -c "irm https://chatgpt.com/codex/install.ps1 | iex"' : "curl -fsSL https://chatgpt.com/codex/install.sh | sh", login: win ? `$env:CODEX_HOME="${S.auto.home}"; codex login` : `CODEX_HOME="${S.auto.home}" codex login`, plan: "ChatGPTのプラン", off: "ChatGPTの設定の「使用状況」で、クレジットの自動購入が切になっているのを、自分で見て確かめた" },
      claude: { install: win ? "irm https://claude.ai/install.ps1 | iex" : "curl -fsSL https://claude.ai/install.sh | bash", login: "claude auth login", plan: "ClaudeのPro・Max・Ultra", off: "claude.aiの設定の「使用量」で、追加利用（usage credits）が切になっているのを、自分で見て確かめた" } };
    const part = (t) => `<section class="tool" id="tool-${t}"></section>`;
    ask("自動送信の準備", [
      { type: "html", name: "", html: `<p>準備にかかるお金は0円。今の定額プランの枠だけを使う。手間は、道具を入れるのに1回、ログインに1回ずつ。使いたいほうだけでよい。</p>${part("codex")}${part("claude")}` },
      ...S.researchers.map((r) => ({ name: "auto-" + r.id, label: `${r.name}（${r.ai || "AI未設定"}）`, type: "select", value: r.auto, options: [["", "コピーして貼る"], ["codex", "Codexで自動で送る"], ["claude", "Claude Codeで自動で送る"]] })),
      { name: "limit", label: "1日に自動で送る回数の上限", type: "number", value: S.lab.auto_limit, tip: "枠の使いすぎを防ぐ。0にすると、自動では1回も送らない。" }], "保存する", async (v) => {
      const ok = ["codex", "claude"].filter((t) => $(`#ok-${t}`)?.checked), change = S.researchers.filter((r) => (v["auto-" + r.id] || "") !== r.auto);
      const need = [...new Set(S.researchers.map((r) => v["auto-" + r.id]).filter(Boolean))].filter((t) => !ok.includes(t));
      if (need.length) throw new Error(`${need.map((t) => TOOLS[t]).join("と")}を使うには、追加のお金がかからない設定を見て、印をつけてください。`);
      await call("/api/do/auto_setup", { ok, limit: v.limit }); for (const r of change) await call("/api/do/researcher", { ...r, auto: v["auto-" + r.id] });
      await refresh(); toast("保存した。");
    });
    const paint = (t, busy) => {
      const s = S.auto.tools[t], i = INFO[t], checked = $(`#ok-${t}`) ? $(`#ok-${t}`).checked : Boolean(S.lab.auto_ok[t]);
      const cmd = (c) => `<div class="cmd"><code>${esc(c)}</code><button type="button" class="b" data-cmd="${esc(c)}">コピー</button></div>`;
      $(`#tool-${t}`).innerHTML = `<div class="head"><div><h3>${TOOLS[t]}</h3><p class="quiet">${i.plan}で使う</p></div><div class="row">${s && !busy ? `<span class="mark ${s.state === "ok" ? "good" : "warn"}">${s.state === "ok" ? "使える" : s.state === "missing" ? "まだ入っていない" : s.state === "login" ? "ログインがまだ" : "今は送らない"}</span>` : ""}<button type="button" class="b" data-check="${t}" ${busy ? "disabled" : ""}>${busy ? "確かめている…" : "確かめる"}</button></div></div>
        ${busy || !s ? "" : s.state === "ok" ? `<p>プラン：${esc(s.plan)}　枠の使用：${s.used}%　追加のお金：かからない（枠の90%で止まる）</p>`
          : s.state === "missing" ? `<p>${win ? "「PowerShell」を開いて" : "ターミナルに"}、次の1行を貼る。終わったら「確かめる」。</p>${cmd(i.install)}`
          : s.state === "login" ? `<p>${esc(s.words.split("。")[0])}。${win ? "「PowerShell」を新しく開いて" : "ターミナルに"}、次の1行を貼る。${TOOLS[t]}の本物のログイン画面が開く。暗証はこのソフトには渡らない。</p>${cmd(i.login)}`
          : `<p class="error">${esc(s.words)}</p>`}
        <label class="check"><input type="checkbox" id="ok-${t}" ${checked ? "checked" : ""}><span>${i.off}</span></label>`;
    };
    const check = async (t) => { paint(t, true); const e = $(".error[role]", dialog); try { S.auto.tools[t] = await call("/api/auto/check", { tool: t }); } catch (x) { e.textContent = x.message; } if ($(`#tool-${t}`)) paint(t); };
    for (const t of ["codex", "claude"]) { paint(t); check(t); }
    $("form", dialog).addEventListener("click", attempt(async (e) => {
      const b = e.target.closest("button"); if (!b) return;
      if (b.dataset.check) await check(b.dataset.check);
      if (b.dataset.cmd) b.textContent = await copy(b.dataset.cmd) ? "コピーした" : "選んでコピーして";
    }));
  },
  quit: () => ask("ソフトを終える", [], "終える", async () => {
    clearTimeout(watch.t); await call("/api/quit", {}); S = null;
    $("#top").innerHTML = "<h1>Kenkyujo</h1>"; $("#nav").innerHTML = ""; $("#main").innerHTML = "<h2>終わった</h2><p>この画面は閉じてよい。データは保存してある。</p>";
  }, { intro: S.auto.jobs.length ? "今、自動で送っている分は中止になる。" : "データは保存してある。次に開くと、続きから始まる。" }),
  stop: () => ask("資料の配布を一時停止する", [], "一時停止する", async () => { await act("pause", { paused: true }); }, { intro: `新しい文を渡せなくする。${S.auto.on ? "自動で送っている分も中止する。" : ""}返事の受け取りと承認はできる。自分で貼ったAIや実験のプログラムは止まらないので、それぞれの画面で止めてください。` }),
  resume: async () => { await act("pause", { paused: false }); toast("配布を再開した。"); },
  plan: (d) => {
    if (!S.researchers.length) return toast("先に研究員を登録してください。");
    const src = d.copy && S.plans.find((p) => p.id === d.copy), auto = S.auto.on && S.researchers.some((r) => r.auto), first = (re) => S.researchers.find((r) => !r.paused && re.test(r.name))?.id || "";
    const guess = src ? src.who : { plan: [first(/作戦|計画|案/)], make: [first(/作る|作成|執筆|制作/)], check: S.researchers.filter((r) => !r.paused && /確認|欠陥|査読|点検/.test(r.name)).map((r) => r.id), judge: [first(/判定|審査/) || first(/作戦|計画/)] };
    const one = (name, label, tip) => ({ name, label, tip, type: "select", value: guess[name]?.[0] || "", options: [["", "この段は飛ばす"], ...people()] });
    const form = ask("課題を足す", [{ name: "kind", label: "進め方", type: "select", value: src?.kind || "free", options: S.options.kinds.map((k) => [k.id, k.name]) }, { type: "html", name: "", html: '<p class="quiet" id="kindhint"></p>' }, { name: "title", label: "やりたいこと", value: src ? src.title : "" }, { name: "request", label: "くわしく（目的、条件、守ること）", type: "area", rows: 5, value: src?.request || "" },
      { type: "html", name: "", html: '<h3>担当</h3>' }, one("plan", "案を考える人"), one("make", "作る人"), { name: "check", label: "弱点を探す人", type: "many", value: guess.check || [], options: people(), tip: "2人以上なら、同じ条件で別々に見て、揃うまで互いの答えを封印する。作った人とは違うAIがよい。" }, one("judge", "判定する人"),
      { name: "go", label: auto ? "最後まで自動で進める" : "答えが揃ったら、すぐ次の段へ進める", type: "check", value: src ? src.go : true, tip: !auto ? "切ると、段ごとに答えを読んで「終わりにする」を押すまで進まない。最後の判定は、いつもあなたが読んで決める。" : "答えが来たら次の担当へ送る。見せていない資料が混ざるおそれ、承認待ち、失敗、枠や回数の上限では止まる。最後は、あなたが読んで決める。" }, ...(auto ? [{ name: "rounds", label: "判定が「直し」のとき、自動で直す回数", type: "select", value: String(src?.rounds ?? 1), options: [...Array(S.options.rounds + 1).keys()].map((n) => [String(n), n ? `${n}回まで` : "直しの前に、自分で読む"]), tip: "1回の直しで、作る・確認・判定をもう一度行うので、その分の枠を使う。" }] : [])],
    "始める", async (v) => {
      const r = await act("plan", { ...v, plan: [v.plan], make: [v.make], judge: [v.judge] }); page = "home"; found = null; draw(); if (!auto) return nextUp(r.id); toast(v.go ? "始めた。答えが来るたびに、自動で次へ進む。" : `${r.ids.length}つの作業を作った。`, !v.go);
    }, { keep: src ? "" : "plan", intro: "選んだ段だけが、順番につながる。前の段の答えは、次の担当へ自動で渡す文に入る。" });
    const hint = () => { const k = S.options.kinds.find((x) => x.id === form.elements.kind.value); $("#kindhint").textContent = [k.hint, k.example].filter(Boolean).join("　"); $("#kindhint").hidden = !k.hint; };
    form.elements.kind.addEventListener("change", hint); hint();
  },
  revise: (d) => { const p = S.plans.find((x) => x.id === d.id); ask("直しに回す", [{ name: "note", label: "ひとこと（なくてもよい）", type: "area", tip: "作る人にだけ伝わる。例：半分の長さにして。2番の指摘は無視してよい。" }], "直しに回す", async (v) => { await act("revise", { id: d.id, ...v }); toast("直しに回した。", !p.go); return nextUp(d.id); }, { intro: "今の成果と、指摘と判定を渡して、直した版を作らせる。前の版も残る。" }); },
  report: (d) => report(d.id),
  held: async (d) => {
    const t = task(d.t), why = t.stages[d.r]?.[1] || "";
    show(sheet(`${nameOf(d.r)}の、止めてある返事`, "", `<div class="notice"><p>${esc(why)}。</p></div>${t.sealed ? '<p class="quiet">独立した初見なので、全員の提出が揃うまで中身は開かない。</p>' : '<div class="doc" tabindex="0"></div>'}<p class="quiet">読んで問題がなければ、このまま使える。使うと、次の人に渡る。もう一度渡すと、枠をもう1回使う。</p>`,
      btn("閉じる", "close") + btn("もう一度渡す", "packet", { r: d.r, t: d.t }) + btn("この返事を使う", "accept", { id: d.id }, "main")), true);
    if (!t.sealed) { const box = $(".doc", dialog); box.innerHTML = MD.render((await call(`/api/text?kind=held&id=${d.id}`)).text); dress(box); }
  },
  accept: async (d) => { const r = await act("accept", { id: d.id }); told(r); return nextUp(task(r.task)?.plan); },
  goset: async (d) => { await act("plan_edit", { id: d.id, go: Boolean(d.on) }); toast(d.on ? "自動で進める。" : "1段ずつ進める形に変えた。まだ送っていない分は取り消した。もう送った分は、返事を待つ。"); },
  goon: async (d) => { await act("plan_edit", { id: d.id, go: true }); toast("続きから進める。"); },
  planclose: async (d) => { const p = S.plans.find((x) => x.id === d.id); if (d.ok) { await act("plan_edit", { id: d.id, close: true }); dialog.close(); toast("完成にした。「課題」からいつでも読める。", true); } else ask("ここで終わりにする", [], "終わりにする", async () => { await act("plan_edit", { id: d.id, close: true }); toast("終わりにした。", true); }, { intro: `「${p.title}」の残りの段は取りやめる。ここまでの答えは残る。` }); },
  person: (d) => { const r = d.id ? person(d.id) : { isolation: "未検証" }; ask(d.id ? `${r.name}の設定・交代` : "研究員を登録する", [
    { name: "name", label: "役の名前", value: r.name, tip: "例：作る役、欠陥探し役" }, { name: "ai", label: "使うAI", value: r.ai, list: ["ChatGPT", "Codex", "Claude", "Gemini"], tip: d.id ? "AIかモデルを替えると、次は新しいチャットへの引き継ぎになる。" : "" }, { name: "model", label: "モデル（なくてもよい）", value: r.model, tip: r.auto ? "自動で送るなら、空か、英数字の正式な名前。" : "" },
    { name: "duty", label: "担当すること", type: "area", value: r.duty }, { name: "authority", label: "自分で判断してよい範囲", type: "area", value: r.authority }, { name: "url", label: "いつも使うチャットの場所（なくてもよい）", value: r.url, tip: "https:// から始まるアドレス。空なら、AIごとの最初の画面を開く。" }, { name: "effort", label: "推論の強さ（なくてもよい）", value: r.effort }, { name: "max_calls", label: "1つの作業で渡せる回数", type: "number", value: r.max_calls || 0, tip: "0なら上限なし。届いた分と、貼ったと申告した分を数える。" },
    { name: "isolation", label: "隔離の状態（あなたの申告）", type: "select", value: r.isolation, options: S.options.isolation }, { name: "evidence", label: "隔離をどう確かめたか", type: "area", value: r.evidence, tip: "「確認済み」にするときは必ず書く。" }, ...(d.id ? [{ name: "paused", label: "休止にする", type: "check", value: r.paused }] : [])],
    d.id ? "保存する" : "登録する", async (v) => { await act("researcher", { auto: r.auto || "", ...v, id: d.id }); toast(d.id ? "保存した。" : "登録した。", true); }, { keep: d.id ? "" : "person" }); },
  files: () => {
    const form = ask("フォルダやファイルを入れる", [{ name: "folder", label: "フォルダを丸ごと", type: "file", folder: true, tip: "同じ名前の資料は、その新しい版になる。.git や node_modules、鍵や暗証が入っていそうなファイルは飛ばす。" }, { name: "files", label: "または、ファイルを選ぶ", type: "file", multiple: true }, { type: "html", name: "", html: '<p id="tally" class="quiet"></p>' }, { name: "kind", label: "種類", type: "select", value: "その他", options: S.options.material }, { name: "audience", type: "audience", value: [], tip: "あとから、まとめて変えられる。" }, { name: "required", label: "必ず渡す資料にする", type: "check" }], "入れる", async (v, say) => {
      const all = [...v.folder, ...v.files]; if (!all.length) throw new Error("フォルダかファイルを選んでください。");
      const count = { added: 0, version: 0, same: 0 }, skipped = []; let group = [], weight = 0, n = 0;
      const send = async () => { if (!group.length) return; const r = await call("/api/do/materials", { files: group, kind: v.kind, audience: v.audience, required: v.required }); for (const k in count) count[k] += r.count[k]; skipped.push(...r.skipped); group = []; weight = 0; };
      const junk = /(^|\/)(\.git|node_modules|__pycache__|\.venv|venv|\.idea|\.vscode)\//;
      for (const f of all) {
        const name = f.webkitRelativePath || f.name; n++; if (junk.test(name)) continue;
        if (f.size > 20971520) { skipped.push({ name, why: "20MBを超えている" }); continue; }
        if (group.length && (weight + f.size > 8e6 || group.length >= 60)) await send();
        group.push({ name, data: await base64(f) }); weight += f.size; say(`${all.length}件のうち${n}件目を入れている。`);
      }
      await send(); await refresh();
      const text = `新しい資料${count.added}件、新しい版${count.version}件、変更なし${count.same}件。`;
      if (!skipped.length) return void toast(text);
      show(sheet("入れ終わった", text, `<h3>飛ばしたファイル${skipped.length}件</h3><ul class="pick">${skipped.slice(0, 200).map((s) => `<li><span>${esc(s.name)}</span><span class="quiet">${esc(s.why)}</span></li>`).join("")}</ul>`, btn("閉じる", "close", {}, "main"))); return true;
    });
    form.addEventListener("change", (e) => { if (e.target.type === "file") { const a = [...form.elements.folder.files, ...form.elements.files.files]; $("#tally").textContent = a.length ? `${a.length}件、合わせて${(a.reduce((x, f) => x + f.size, 0) / 1e6).toFixed(1)}MB` : ""; } });
  },
  paste: () => ask("文章を貼って資料にする", [{ name: "name", label: "名前" }, { name: "text", label: "中身", type: "area", rows: 7 }, { name: "kind", label: "種類", type: "select", value: "その他", options: S.options.material }, { name: "audience", type: "audience", value: [] }, { name: "required", label: "必ず渡す資料にする", type: "check" }], "資料にする", async (v) => { if (S.materials.some((m) => !m.retired && m.name === v.name.trim())) throw new Error("同じ名前の資料がある。その資料の「新しい版を入れる」から入れるか、別の名前にしてください。"); await act("material", v); toast("資料にした。", true); }, { keep: "paste" }),
  version: (d) => { const m = material(d.id); ask(`「${m.name}」の新しい版`, [{ name: "files", label: "ファイル", type: "file" }, { name: "text", label: "または、文章を貼る", type: "area" }], "新しい版にする", async (v) => {
    if (!v.files.length && !v.text.trim()) throw new Error("ファイルを選ぶか、文章を貼ってください。");
    const r = await act("material", { id: m.id, ...(v.files.length ? { data: await base64(v.files[0]) } : { text: v.text }) }); toast(r.result === "same" ? "前の版と同じ中身だった。" : "新しい版にした。前の版も残っている。", true); }); },
  material: (d) => { const m = material(d.id); ask(`「${m.name}」の設定`, [{ name: "kind", label: "種類", type: "select", value: m.kind, options: S.options.material }, { name: "audience", type: "audience", value: m.audience, tip: "ここで外しても、すでに渡した分は取り消せない。" }, { name: "required", label: "必ず渡す資料にする", type: "check", value: m.required }, { name: "retired", label: "もう使わない（消えずに残る）", type: "check", value: m.retired }], "保存する", async (v) => { await act("material", { ...v, id: m.id }); toast("保存した。", true); }); },
  unpick: () => { picked.clear(); $("#stock").innerHTML = stock(); },
  bulk: () => ask(`${picked.size}件をまとめて設定する`, [{ name: "do_audience", label: "見せる相手を、下のとおりにする", type: "check" }, { name: "audience", type: "audience", value: [] }, { name: "kind", label: "種類", type: "select", value: "", options: [["", "変えない"], ...S.options.material] }, { name: "required", label: "必ず渡す", type: "select", value: "", options: [["", "変えない"], ["1", "必ず渡す"], ["0", "必ずは渡さない"]] }, { name: "retired", label: "使うかどうか", type: "select", value: "", options: [["", "変えない"], ["0", "使う"], ["1", "もう使わない（消えずに残る）"]] }], "まとめて変える", async (v) => {
    const c = { ids: [...picked] }; if (v.do_audience) c.audience = v.audience; if (v.kind) c.kind = v.kind; if (v.required) c.required = v.required === "1"; if (v.retired) c.retired = v.retired === "1";
    if (Object.keys(c).length === 1) throw new Error("変えることを1つ以上選んでください。"); picked.clear(); await act("materials_edit", c); toast(`${c.ids.length}件を変えた。`, true); }),
  memory: (d) => { const m = d.id ? S.memory.find((x) => x.id === d.id) : { kind: "確定事項", audience: "all" }; ask(d.id ? "記憶を直す" : "記憶を足す", [{ name: "kind", label: "分類", type: "select", value: m.kind, options: S.options.memory }, { name: "text", label: "内容", type: "area", value: m.text }, { name: "source", label: "出どころ（なくてもよい）", value: m.source, tip: "例：実験12の結果" }, { name: "audience", type: "audience", value: m.audience }, ...(d.id ? [{ name: "retired", label: "取り下げる（消えずに残る）", type: "check", value: m.retired }] : [])], "保存する", async (v) => { await act("memory", { ...v, id: d.id }); toast("保存した。", true); }, { keep: d.id ? "" : "memory" }); },
  past: (d) => { const m = S.memory.find((x) => x.id === d.id); show(sheet("前の内容", "", `<ul class="list">${[...m.past].reverse().map((p) => `<li><time class="quiet">${when(p.at)}まで</time><div class="grow">${esc(p.kind)}：${esc(p.text)}</div></li>`).join("")}</ul>`, btn("閉じる", "close", {}, "main"))); },
  approval: (d) => { const a = d.id ? S.approvals.find((x) => x.id === d.id) : { opinions: [], audience: "all" }; ask(d.id ? "承認の内容を直す" : "承認する事を足す", [{ name: "title", label: "何を決めるか", value: a.title }, { name: "reason", label: "なぜ必要か", type: "area", value: a.reason }, { name: "merits", label: "良くなる点", type: "area", value: a.merits }, { name: "risks", label: "困る点", type: "area", value: a.risks }, { name: "scope", label: "承認したら任せる範囲", type: "area", value: a.scope, tip: "この範囲の細かい作業は、もう承認を求めなくてよい。" },
    ...S.researchers.map((r) => ({ name: "op-" + r.id, label: `${r.name}の意見`, type: "select", value: a.opinions.find((o) => o.researcher === r.id)?.stance || "", options: [["", "聞いていない"], ...S.options.stances] })), { name: "audience", type: "audience", value: a.audience, tip: "承認したあと、題名と任せる範囲だけを伝える相手。意見は伝えない。" }], "保存する", async (v) => {
    const opinions = S.researchers.filter((r) => v["op-" + r.id]).map((r) => ({ researcher: r.id, stance: v["op-" + r.id], note: a.opinions.find((o) => o.researcher === r.id)?.note || "" }));
    await act("approval", { ...v, opinions, id: d.id }); toast("保存した。", true); }, { keep: d.id ? "" : "approval" }); },
  decide: async (d) => { if (d.d === "approved") { stamped = d.id; await act("decide", { id: d.id, decision: d.d }); toast("承認した。"); } else ask(DECIDED[d.d] + "にする", [{ name: "comment", label: "ひとこと（なくてもよい）", type: "area" }], DECIDED[d.d] + "にする", async (v) => { stamped = d.id; await act("decide", { id: d.id, decision: d.d, ...v }); toast(DECIDED[d.d] + "にした。"); }); },
  task: (d) => { const src = d.id || d.copy, t = src ? { ...task(src) } : { assignees: [], after: [], materials: [], pass_results: true }; if (d.copy) t.title += "（2回目）"; const fixed = d.id && t.frozen;
    ask(d.id ? "作業の内容" : d.copy ? "複製して新しい作業にする" : "作業を1つ作る", [{ name: "title", label: "作業の名前", value: t.title }, { name: "request", label: "頼むこと", type: "area", value: t.request }, { name: "assignees", label: "担当", type: "many", value: t.assignees, options: people() }, { name: "blind", label: "独立した初見にする", type: "check", value: t.blind, tip: "担当が2人以上のとき。全員が出すまで互いの答えを封印し、最初に渡した時の条件で固定する。" }, { name: "after", label: "先に終える作業", type: "many", value: t.after, options: S.tasks.filter((x) => x.id !== d.id && x.status !== "dropped").map((x) => [x.id, x.title]) }, { name: "pass_results", label: "先の作業の答えを、一緒に渡す", type: "check", value: t.pass_results }, { name: "approval", label: "先に必要な承認", type: "select", value: t.approval || "", options: [["", "なし"], ...S.approvals.filter((a) => a.status !== "rejected" || a.id === t.approval).map((a) => [a.id, a.title])] }, { name: "due", label: "期限（なくてもよい）", type: "date", value: t.due }], d.id ? "保存する" : "作業を作る", async (v) => { await act("task", { ...v, materials: t.materials, id: d.id }); toast("保存した。", true); },
    { keep: src ? "" : "task", intro: fixed ? `条件は${when(t.frozen)}に固定済み。変えられるのは期限だけ。別の条件で聞くなら、複製してください。` : "" }); },
  status: async (d) => { await act("task_status", { id: d.id, status: d.s }); if (dialog.open) dialog.close(); toast(d.s === "done" ? "終わりにした。" : "進行中に戻した。", true); },
  trouble: (d) => ask("何が問題か", [{ name: "note", label: "問題", type: "area" }], "保存する", async (v) => { await act("task_status", { id: d.id, status: "problem", note: v.note }); toast("問題ありにした。", true); }),
  drop: (d) => ask(`「${task(d.id).title}」を取りやめる`, [{ name: "note", label: "理由（なくてもよい）", type: "area" }], "取りやめる", async (v) => { await act("task_status", { id: d.id, status: "dropped", note: v.note }); toast("取りやめた。", true); }, { intro: "消えずに残り、あとで再開できる。" }),
  packet: (d) => packetDialog(d.r, d.t, d.mode),
  sent: async (d) => { await act("packet_status", { id: d.id, status: "sent" }); toast("貼ったことを、本人申告として記録した。"); },
  arrived: async (d) => { await act("packet_status", { id: d.id, status: "received" }); if (dialog.open) dialog.close(); toast("届いたことを、本人申告として記録した。次から変わった所だけ渡せる。"); },
  discard: async (d) => { await act("packet_status", { id: d.id, status: "discarded" }); toast("渡すのをやめた。"); },
  take, review: (d) => review(d.id),
  submit: (d) => submitForm(d.t, d.r),
  open_early: (d) => ask("封印を今開ける", [], "開ける", async () => { await act("open_early", { id: d.id }); toast("開けた。記録に残した。"); }, { intro: "まだ全員が出していない。今開けると、残りの提出は「独立した初見」として数えられなくなる。" }),
  read: async (d) => { const { text } = await call(`/api/text?kind=${d.kind}&id=${d.id}`), x = d.kind === "submission", nice = x || (d.kind === "material" && /\.(md|markdown)$/i.test(material(d.id).name)); show(sheet(x ? "提出を読む" : d.kind === "packet" ? "渡した文" : material(d.id).name, "", nice ? '<div class="doc" tabindex="0"></div>' : '<pre tabindex="0"></pre>', (x ? btn("資料にする", "promote", { id: d.id }) : "") + btn("閉じる", "close", {}, "main")), true); if (nice) { const box = $(".doc", dialog); box.innerHTML = MD.render(x ? bodyOf(text) : text); dress(box); } else $("pre", dialog).textContent = text; },
  promote: (d) => ask("答えを資料にする", [{ name: "audience", type: "audience", value: [] }, { name: "accept", label: "中身を読んで、選んだ相手に見せてよいと確かめた", type: "check", tip: "その相手に見せていない資料を読んで書かれた答えのときだけ、印が要る。" }], "資料にする", async (v) => { await act("promote", { id: d.id, ...v }); toast("資料にした。"); }),
  check: async () => { const n = (await call("/api/check")).problems.length; await refresh(); toast(n ? `合わない所が${n}件ある。` : "全部のファイルを読み直した。合わない所はない。"); },
  backup: async () => { const r = await act("backup"); toast(r.error || "控えを取った。"); },
  restore: (d) => ask("この時に戻す", [], "戻す", async () => { await act("restore", { name: d.name }); toast("戻した。"); }, { intro: "今の状態も控えに取ってから戻すので、やり直せる。入れた資料のファイルと、これまでの記録は消えない。" }),
  acknowledge: () => ask("今の状態で続ける", [{ name: "reason", label: "合わない理由", type: "area", tip: "例：自分でファイルを直した。警告の内容と一緒に記録に残る。" }], "記録して続ける", async (v) => { await act("acknowledge", v); toast("記録した。"); }),
  export: async () => { const r = await fetch("/api/export", { headers: { "X-Lab": token } }); if (!r.ok) throw new Error("書き出せなかった。"); save(await r.blob(), "kenkyujo-data.zip", "application/zip"); },
};
document.addEventListener("click", attempt(async (e) => {
  for (const m of $$("details.menu[open]")) if (!m.contains(e.target) || e.target.closest("button")) m.open = false;
  const b = e.target.closest("button"); if (!b) return;
  if (b.dataset.page) return GO.page({ to: b.dataset.page });
  if (b.dataset.go) await GO[b.dataset.go]({ ...b.dataset });
}));
document.addEventListener("keydown", (e) => { if (e.key === "Escape") for (const m of $$("details.menu[open]")) { m.open = false; $("summary", m).focus(); } });
document.addEventListener("input", (e) => { if (e.target.id === "filter" && !e.isComposing) { filter = e.target.value; $("#stock").innerHTML = stock(); } });
document.addEventListener("compositionend", (e) => { if (e.target.id === "filter") { filter = e.target.value; $("#stock").innerHTML = stock(); } });
document.addEventListener("change", (e) => {
  if (e.target.dataset.pick) e.target.checked ? picked.add(e.target.dataset.pick) : picked.delete(e.target.dataset.pick);
  else if (e.target.id === "pickall") { const f = filter.toLowerCase().split(/\s+/).filter(Boolean); picked = new Set(e.target.checked ? S.materials.filter((m) => (showOld || !m.retired) && f.every((w) => `${m.name} ${m.kind} ${audience(m.audience)}`.toLowerCase().includes(w))).map((m) => m.id) : []); }
  else return;
  $("#stock").innerHTML = stock();
});
dialog.addEventListener("close", () => { if (stale) refresh().catch(() => {}); });
addEventListener("focus", () => { if (S && !busyHands()) refresh().catch(() => {}); });
refresh().catch((e) => { $("#main").innerHTML = `<div class="notice bad"><h3>開けなかった</h3><p>${esc(e.message)}</p></div>`; });
