"use strict";
/* Turn an AI's Markdown into safe HTML. Everything is escaped first; only the marks below become tags, and nothing is ever loaded from outside. */
const MD = (() => {
  const esc = (x) => String(x ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  function inline(text) {
    if (text.length > 6000) return esc(text);     // one enormous paragraph: plain text, so no input can freeze the screen
    const kept = [], keep = (html) => `\u0001${kept.push(html) - 1}\u0002`;
    let t = text.replace(/[\u0001\u0002]/g, "").replace(/(`+)([^]*?[^`])\1(?!`)/g, (_, a, code) => keep(`<code>${esc(code.trim())}</code>`));
    t = t.replace(/!?\[([^\]\n]{1,300})\]\((https?:\/\/[^\s()<>"]+(?:\([^\s()<>"]*\))?[^\s()<>"]*)\)/g, (_, label, url) => keep(`<a href="${esc(url)}" target="_blank" rel="noopener noreferrer">${esc(label)}</a>`));
    t = t.replace(/https?:\/\/[^\s<>"'、。）」\u0001]+/g, (url) => keep(`<a href="${esc(url)}" target="_blank" rel="noopener noreferrer">${esc(url)}</a>`));
    t = esc(t).replace(/\*\*(?=\S)([^\n]+?)\*\*/g, "<strong>$1</strong>").replace(/~~(?=\S)([^\n]+?)~~/g, "<del>$1</del>")
      .replace(/(^|[^\w*])\*(?=[^\s*])([^*\n]+?)\*(?![\w*])/g, "$1<em>$2</em>").replace(/&lt;br\s*\/?&gt;/g, "<br>");
    for (let i = 0; i < 3; i++) t = t.replace(/\u0001(\d+)\u0002/g, (_, n) => kept[n]);
    return t;
  }
  const cells = (row) => row.trim().replace(/^\||\|$/g, "").split(/(?<!\\)\|/).map((c) => c.trim().replace(/\\\|/g, "|"));
  function list(rows) {
    const mark = /^(\s*)([-*+・]|\d{1,3}[.)．])\s+(.*)$/, deep = (s) => s.replace(/\t/g, "    ").length;
    let html = "", stack = [];
    for (const row of rows) {
      const m = row.match(mark);
      if (!m) { html += "<br>" + inline(row.trim()); continue; }
      const at = deep(m[1]), kind = /\d/.test(m[2]) ? "ol" : "ul";
      while (stack.length && at < stack.at(-1).at) html += `</li></${stack.pop().kind}>`;
      if (!stack.length || at > stack.at(-1).at + 1) { const n = parseInt(m[2], 10); stack.push({ at, kind }); html += kind === "ol" && n > 1 ? `<ol start="${n}">` : `<${kind}>`; }
      else if (stack.at(-1).kind !== kind) { const n = parseInt(m[2], 10); html += `</li></${stack.pop().kind}><${kind}${kind === "ol" && n > 1 ? ` start="${n}"` : ""}>`; stack.push({ at, kind }); }
      else html += "</li>";
      const box = m[3].match(/^\[([ xX])\]\s+(.*)$/);
      html += "<li>" + (box ? `${box[1] === " " ? "☐" : "☑"} ${inline(box[2])}` : inline(m[3]));
    }
    while (stack.length) html += `</li></${stack.pop().kind}>`;
    return html;
  }
  function render(source, depth = 0) {
    const lines = String(source ?? "").replace(/\r\n?/g, "\n").split("\n"), out = [], item = /^\s*([-*+・]|\d{1,3}[.)．])\s+\S/;
    let i = 0;
    while (i < lines.length) {
      const line = lines[i];
      if (!line.trim()) { i++; continue; }
      let m = line.match(/^(\s{0,3})(`{3,}|~{3,})\s*([^`]*)$/);
      if (m) {
        const body = [], end = new RegExp(`^\\s{0,3}${m[2][0]}{${m[2].length},}\\s*$`); i++;
        while (i < lines.length && !end.test(lines[i])) body.push(lines[i++]);
        i++; out.push(`<div class="code" data-lang="${esc(m[3].trim().split(/\s/)[0])}"><pre><code>${esc(body.join("\n"))}</code></pre></div>`); continue;
      }
      if ((m = line.match(/^\s{0,3}(#{1,6})\s+(.*?)\s*#*$/))) { const n = Math.min(6, m[1].length + 2); out.push(`<h${n}>${inline(m[2])}</h${n}>`); i++; continue; }
      if (/^\s{0,3}([-*_])(\s*\1){2,}\s*$/.test(line)) { out.push("<hr>"); i++; continue; }
      if (line.includes("|") && i + 1 < lines.length && /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/.test(lines[i + 1]) && lines[i + 1].includes("-") && cells(line).length === cells(lines[i + 1]).length) {
        const headRow = cells(line), side = cells(lines[i + 1]).map((c) => /^:.*:$/.test(c) ? "mid" : /:$/.test(c) ? "end" : ""), body = []; i += 2;
        while (i < lines.length && lines[i].includes("|") && lines[i].trim()) body.push(cells(lines[i++]));
        const row = (r, tag) => `<tr>${headRow.map((_, k) => `<${tag}${side[k] ? ` class="${side[k]}"` : ""}>${inline(r[k] ?? "")}</${tag}>`).join("")}</tr>`;
        out.push(`<div class="table"><table><thead>${row(headRow, "th")}</thead><tbody>${body.map((r) => row(r, "td")).join("")}</tbody></table></div>`); continue;
      }
      if (depth < 8 && /^\s{0,3}>/.test(line)) { const body = []; while (i < lines.length && /^\s{0,3}>/.test(lines[i])) body.push(lines[i++].replace(/^\s{0,3}>\s?/, "")); out.push(`<blockquote>${render(body.join("\n"), depth + 1)}</blockquote>`); continue; }
      if (item.test(line)) {
        const rows = [];
        while (i < lines.length && (item.test(lines[i]) || (/^\s{2,}\S/.test(lines[i]) && !/^\s*(`{3,}|~{3,})/.test(lines[i])) || (!lines[i].trim() && item.test(lines[i + 1] ?? "")))) { if (lines[i].trim()) rows.push(lines[i]); i++; }
        out.push(list(rows)); continue;
      }
      const body = [];
      while (i < lines.length && lines[i].trim() && !(/^\s{0,3}(#{1,6}\s|`{3,}|~{3,})/.test(lines[i]) || (depth < 8 && /^\s{0,3}>/.test(lines[i]))) && !(body.length && item.test(lines[i])) && !(body.length && lines[i].includes("|") && /^\s*\|?\s*:?-+:?\s*\|/.test(lines[i + 1] ?? ""))) body.push(lines[i++]);
      if (!body.length) body.push(lines[i++]);
      out.push(`<p>${inline(body.join("\n")).replace(/\n/g, "<br>")}</p>`);
    }
    return out.join("\n");
  }
  return { render, inline };
})();
if (typeof module !== "undefined") module.exports = MD;
