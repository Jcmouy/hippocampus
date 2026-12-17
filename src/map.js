// Visual map of the wiki: one self-contained HTML file (no network, no dependencies) with every page as a dot,
// every [[link]] as a line, colours by page type, size by how many pages link to it. Side panel: orphans
// (nothing links to them), hubs (most connected), broken links and overloaded pages (over size.maxPageTokens).
// Usage: hippo map [--out file] [--json]   (default file: <vault>/.map.html, git-ignored)
"use strict";
const fs = require("fs");
const path = require("path");
const L = require("./lib");

function graph(P) {
  const cfg = L.config(P).size;
  const nodes = L.wikiPages(P).map((f) => {
    const t = fs.readFileSync(f, "utf8");
    const { fm, body } = L.fmOf(t);
    return { id: path.basename(f, ".md"), file: path.relative(P.vault, f).replace(/\\/g, "/"), type: String(fm.type || "page"), status: String(fm.status || ""),
      tldr: L.stripInvisible(String(fm.tldr || "")).slice(0, 240), tokens: L.tokensEst(t), links: [...new Set([...body.matchAll(/\[\[([^\]|#]+)/g)].map((m) => m[1].trim()))], in: 0, out: 0 };
  });
  const ids = new Set(nodes.map((n) => n.id));
  const archived = new Set(L.wikiPages(P, { archive: true }).map((f) => path.basename(f, ".md"))); // a link to an archived page is not broken (lint agrees)
  const edges = [], broken = [];
  for (const n of nodes) for (const l of n.links) {
    if (l === n.id) continue;
    if (ids.has(l)) edges.push({ s: n.id, t: l }); else if (!archived.has(l)) broken.push({ from: n.id, to: l });
  }
  const inDeg = {};
  for (const e of edges) inDeg[e.t] = (inDeg[e.t] || 0) + 1;
  for (const n of nodes) { n.in = inDeg[n.id] || 0; n.out = edges.filter((e) => e.s === n.id).length; delete n.links; }
  const orphans = nodes.filter((n) => !n.in).map((n) => n.id);
  const hubs = [...nodes].sort((a, b) => b.in + b.out - (a.in + a.out)).filter((n) => n.in + n.out > 0).slice(0, 8).map((n) => ({ id: n.id, links: n.in + n.out }));
  const heavy = nodes.filter((n) => n.tokens > cfg.maxPageTokens).map((n) => ({ id: n.id, tokens: n.tokens }));
  return { generated: new Date().toISOString().slice(0, 16).replace("T", " "), nodes, edges, orphans, hubs, broken, heavy };
}

/** JSON that is safe inside a <script> element. */
const safeJson = (o) => JSON.stringify(o).replace(/</g, "\\u003c").replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029");

function html(g) {
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'">
<title>Hippocampus map</title>
<style>
:root{color-scheme:light dark;--bg:#fbfaf7;--fg:#1d1d1b;--mute:#6b6a65;--line:#c9c6bd;--panel:#f2f0ea}
@media(prefers-color-scheme:dark){:root{--bg:#171716;--fg:#ecebe6;--mute:#a19f98;--line:#4a4844;--panel:#22211f}}
body{margin:0;font:14px/1.45 system-ui,sans-serif;background:var(--bg);color:var(--fg);display:flex;height:100vh}
#side{width:300px;overflow:auto;padding:16px;background:var(--panel);box-sizing:border-box}
#side h1{font-size:17px;margin:0 0 4px} #side h2{font-size:13px;margin:16px 0 6px;color:var(--mute);text-transform:uppercase;letter-spacing:.04em}
#side ul{margin:0;padding-left:18px} #side li{cursor:pointer} .mute{color:var(--mute)}
#info{margin-top:12px;padding:10px;border-radius:8px;background:var(--bg);min-height:40px}
svg{flex:1;height:100vh;cursor:grab} line{stroke:var(--line);stroke-width:1} text{font-size:11px;fill:var(--fg);pointer-events:none}
circle{stroke:var(--bg);stroke-width:1.5} circle.orphan{stroke:#d1453b;stroke-width:2.5} circle.sel{stroke:var(--fg);stroke-width:3}
.legend span{display:inline-block;margin-right:10px} .dot{display:inline-block;width:9px;height:9px;border-radius:50%;margin-right:4px}
</style></head><body>
<div id="side">
<h1>Wiki map</h1><div class="mute" id="meta"></div>
<div class="legend" id="legend"></div>
<div id="info" class="mute">Click a dot to see the page. Drag to move, scroll to zoom.</div>
<h2>Orphans (nothing links here)</h2><ul id="orphans"></ul>
<h2>Hubs (most connected)</h2><ul id="hubs"></ul>
<h2>Broken links</h2><ul id="broken"></ul>
<h2>Overloaded pages</h2><ul id="heavy"></ul>
</div>
<svg id="svg"><g id="vp"><g id="edges"></g><g id="nodes"></g></g></svg>
<script>
const G = ${safeJson(g)};
const COLORS = {source:"#3b7dd8",entity:"#2f9e6e",concept:"#8a5cd1",comparison:"#d08a1f",synthesis:"#d1453b",decision:"#1f9aa8",lesson:"#c2477f"};
const col = (t) => COLORS[t] || "#8c8a83";
const $ = (id) => document.getElementById(id);
const el = (tag, attrs, parent) => { const e = document.createElementNS("http://www.w3.org/2000/svg", tag); for (const k in attrs) e.setAttribute(k, attrs[k]); parent.appendChild(e); return e; };
const li = (text, id) => { const x = document.createElement("li"); x.textContent = text; if (id) x.onclick = () => select(id); return x; };
$("meta").textContent = G.nodes.length + " pages, " + G.edges.length + " links, made " + G.generated;
for (const t of [...new Set(G.nodes.map((n) => n.type))]) { const s = document.createElement("span"); const d = document.createElement("i"); d.className = "dot"; d.style.background = col(t); s.append(d, t); $("legend").append(s); }
const fill = (id, items, text, key) => { if (!items.length) $(id).append(li("none")); for (const x of items) $(id).append(li(text(x), key(x))); };
fill("orphans", G.orphans, (x) => x, (x) => x);
fill("hubs", G.hubs, (x) => x.id + " (" + x.links + ")", (x) => x.id);
fill("broken", G.broken, (x) => x.from + " -> " + x.to, (x) => x.from);
fill("heavy", G.heavy, (x) => x.id + " (~" + x.tokens + " tokens)", (x) => x.id);

const W = () => $("svg").clientWidth, H = () => $("svg").clientHeight;
const byId = {}; G.nodes.forEach((n, i) => { const a = 2 * Math.PI * i / Math.max(1, G.nodes.length); n.x = W() / 2 + Math.cos(a) * 200; n.y = H() / 2 + Math.sin(a) * 200; n.vx = 0; n.vy = 0; byId[n.id] = n; });
const E = G.edges.map((e) => ({ s: byId[e.s], t: byId[e.t] }));
const lines = E.map(() => el("line", {}, $("edges")));
const orph = new Set(G.orphans);
const dots = G.nodes.map((n) => { const c = el("circle", { r: 5 + Math.min(14, Math.sqrt(n.in) * 4), fill: col(n.type), class: orph.has(n.id) ? "orphan" : "" }, $("nodes")); c.onclick = (ev) => { ev.stopPropagation(); select(n.id); }; return c; });
const labels = G.nodes.map((n) => { const t = el("text", { dx: 9, dy: 4 }, $("nodes")); t.textContent = n.id; return t; });
let sel = null;
function select(id) {
  const n = byId[id]; if (!n) return; sel = id;
  dots.forEach((d, i) => d.classList.toggle("sel", G.nodes[i].id === id));
  const box = $("info"); box.className = ""; box.textContent = "";
  const b = document.createElement("b"); b.textContent = n.id; box.append(b);
  const meta = document.createElement("div"); meta.className = "mute"; meta.textContent = n.type + (n.status ? ", " + n.status : "") + " | " + n.file + " | in " + n.in + ", out " + n.out; box.append(meta);
  const p = document.createElement("div"); p.textContent = n.tldr || "(no tldr)"; box.append(p);
}
let k = 1;
function tick() {
  const N = G.nodes;
  for (let i = 0; i < N.length; i++) for (let j = i + 1; j < N.length; j++) {
    const a = N[i], b = N[j]; let dx = a.x - b.x, dy = a.y - b.y, d2 = dx * dx + dy * dy || 1; if (d2 > 90000) continue;
    const f = 900 / d2; a.vx += dx * f; a.vy += dy * f; b.vx -= dx * f; b.vy -= dy * f;
  }
  for (const e of E) { const dx = e.t.x - e.s.x, dy = e.t.y - e.s.y, d = Math.sqrt(dx * dx + dy * dy) || 1, f = (d - 90) * 0.02; e.s.vx += dx / d * f; e.s.vy += dy / d * f; e.t.vx -= dx / d * f; e.t.vy -= dy / d * f; }
  for (const n of N) { n.vx += (W() / 2 - n.x) * 0.002; n.vy += (H() / 2 - n.y) * 0.002; if (n !== drag) { n.x += n.vx * k; n.y += n.vy * k; } n.vx *= 0.6; n.vy *= 0.6; }
  k = Math.max(0.02, k * 0.995);
  E.forEach((e, i) => { lines[i].setAttribute("x1", e.s.x); lines[i].setAttribute("y1", e.s.y); lines[i].setAttribute("x2", e.t.x); lines[i].setAttribute("y2", e.t.y); });
  N.forEach((n, i) => { dots[i].setAttribute("cx", n.x); dots[i].setAttribute("cy", n.y); labels[i].setAttribute("x", n.x); labels[i].setAttribute("y", n.y); });
  requestAnimationFrame(tick);
}
let drag = null, pan = null, view = { x: 0, y: 0, s: 1 };
const vp = () => $("vp").setAttribute("transform", "translate(" + view.x + "," + view.y + ") scale(" + view.s + ")");
const pt = (ev) => ({ x: (ev.offsetX - view.x) / view.s, y: (ev.offsetY - view.y) / view.s });
$("svg").addEventListener("mousedown", (ev) => { const p = pt(ev); drag = G.nodes.find((n) => (n.x - p.x) ** 2 + (n.y - p.y) ** 2 < 150) || null; if (!drag) pan = { x: ev.offsetX - view.x, y: ev.offsetY - view.y }; });
$("svg").addEventListener("mousemove", (ev) => { if (drag) { const p = pt(ev); drag.x = p.x; drag.y = p.y; k = Math.max(k, 0.3); } else if (pan) { view.x = ev.offsetX - pan.x; view.y = ev.offsetY - pan.y; vp(); } });
addEventListener("mouseup", () => { drag = null; pan = null; });
$("svg").addEventListener("wheel", (ev) => { ev.preventDefault(); const f = ev.deltaY < 0 ? 1.1 : 0.9; view.x = ev.offsetX - (ev.offsetX - view.x) * f; view.y = ev.offsetY - (ev.offsetY - view.y) * f; view.s *= f; vp(); }, { passive: false });
tick();
</script></body></html>
`;
}

function run(argv) {
  const P = L.paths(L.vaultDir(argv));
  if (!fs.existsSync(P.wiki)) { console.error(`No wiki at ${P.wiki}: run hippo init first.`); process.exit(1); }
  const g = graph(P);
  if (L.flag(argv, "--json")) return console.log(JSON.stringify(g, null, 1));
  const out = path.resolve(L.opt(argv, "--out", P.map));
  fs.writeFileSync(out, html(g));
  console.log(`map written: ${out}\n${g.nodes.length} pages, ${g.edges.length} links, ${g.orphans.length} orphan(s), ${g.broken.length} broken link(s), ${g.heavy.length} overloaded page(s). Open it in a browser.`);
}
module.exports = { graph, html, run };
if (require.main === module) run(process.argv.slice(2));
