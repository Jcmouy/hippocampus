// Splits one long wiki page into a short hub page and parts, without a model call.
// Usage: hippo split <page>                            -> the plan, with token counts (changes nothing)
//        hippo split <page> --keep "A,B" --own "C,D"   -> adjust it: keep sections A and B on the hub; give C and D pages of their own
//        hippo split <page> ... --apply                -> write it (a user-approved action): parts, hub, index, log
// By default, sections whose heading holds a date (a release, a dated state) move to <page>-history, and the rest stay.
// The hub keeps its summary and gets a "## Parts" list, so every link to the page still lands on the right overview.
"use strict";
const fs = require("fs");
const path = require("path");
const L = require("./lib");

const DATED = /\b\d{4}-\d{2}-\d{2}\b/;
// Sections a page needs to keep where they are (the wiki's own structure).
const STRUCTURAL = /^(counter-arguments|contradictions|parts|sources)\b/i;
const fold = (s) => String(s).normalize("NFD").replace(/[\u0300-\u036F]/g, "").toLowerCase().trim();
const list = (v) => String(v || "").split(",").map((x) => fold(x)).filter(Boolean);

/** The page as frontmatter text, the summary before its first "## " heading, and its sections (code fences respected). */
function parse(text) {
  const m = text.match(/^(\uFEFF?---\r?\n[\s\S]*?\r?\n---)(\r?\n|$)/);
  const fmText = m ? m[1] : "";
  const lines = (m ? text.slice(m[0].length) : text).split(/\r?\n/);
  const pre = [], /** @type {Array<{heading: string, lines: string[], to: string}>} */ sections = [];
  let fence = false, /** @type {any} */ cur = null;
  for (const line of lines) {
    if (/^\s*(```|~~~)/.test(line)) fence = !fence;
    if (!fence && /^## /.test(line)) { cur = { heading: line.slice(3).trim(), lines: [line], to: "" }; sections.push(cur); continue; }
    (cur ? cur.lines : pre).push(line);
  }
  return { fmText, pre, sections };
}
const textOf = (lines) => lines.join("\n").replace(/\s+$/, "");

/** Where each section goes: "keep" (the hub), "history", or a page of its own. */
function plan(P, name, opts = {}) {
  const f = L.wikiPages(P).find((x) => path.basename(x, ".md") === name);
  if (!f) throw new Error(`page not found: ${name}`);
  // Work on "\n" lines; apply() writes the page's own line ending back (a Windows page stays CRLF, with no "\r\r\n").
  const text = L.stripBom(fs.readFileSync(f, "utf8")).replace(/\r\n/g, "\n");
  const { fm } = L.fmOf(text);
  const { fmText, pre, sections } = parse(text);
  const keep = list(opts.keep), own = list(opts.own);
  const starts = (h, xs) => xs.some((x) => fold(h).startsWith(x));
  const archived = new Set(L.wikiPages(P, { archive: true }).map((x) => path.basename(x, ".md")));
  const live = new Map(L.wikiPages(P).map((x) => [path.basename(x, ".md"), x]));
  // A part that an earlier split of this page made ("Part of [[name]]" in its body) takes the new sections too.
  const ours = (n) => { try { return live.has(n) && new RegExp(`^Part of \\[\\[${name.replace(/-/g, "\\-")}\\]\\]`, "m").test(fs.readFileSync(String(live.get(n)), "utf8")); } catch { return false; } };
  const parts = new Map();
  const part = (key, mk) => { if (!parts.has(key)) parts.set(key, mk()); return parts.get(key); };
  const unused = [...keep, ...own].filter((x) => !sections.some((s) => fold(s.heading).startsWith(x)));
  for (const s of sections) {
    if (STRUCTURAL.test(s.heading) || starts(s.heading, keep)) s.to = "keep";
    else if (starts(s.heading, own)) {
      const base = L.slug(s.heading.replace(/\([^)]*\)/g, " ").split(/\s+/).filter(Boolean).slice(0, 4).join(" ")) || "part";
      s.to = `${name}-${base}`.slice(0, 60).replace(/-+$/, "");
      part(s.to, () => ({ name: s.to, kind: "own", sections: [] })).sections.push(s);
    } else if (DATED.test(s.heading)) {
      s.to = `${name}-history`;
      part(s.to, () => ({ name: s.to, kind: "history", sections: [] })).sections.push(s);
    } else s.to = "keep";
  }
  const limit = L.config(P).size.maxPageTokens || 3000;
  const out = [...parts.values()].map((p) => ({ ...p, tokens: L.tokensEst(p.sections.map((s) => textOf(s.lines)).join("\n\n")) + 120, existing: ours(p.name) ? String(live.get(p.name)) : "", clash: archived.has(p.name) && !ours(p.name) }));
  const hubSections = sections.filter((s) => s.to === "keep");
  const hubTokens = L.tokensEst(fmText + textOf(pre) + hubSections.map((s) => textOf(s.lines)).join("\n")) + out.length * 40 + 20;
  return { f, name, fm, fmText, pre, sections, hubSections, parts: out, hubTokens, tokens: L.tokensEst(text), limit, unused };
}

/** The "tldr" of a part: for history, its headings; for a section of its own, its first sentence. */
function tldrOf(p, parent) {
  if (p.kind === "history") return `Dated updates moved out of ${parent}: ${p.sections.map((s) => s.heading).join("; ")}`.slice(0, 220);
  const first = p.sections[0].lines.slice(1).map((l) => l.replace(/^[-*>\s#]+/, "").replace(/[`*_[\]]/g, "").trim()).find((l) => l.length > 10) || p.sections[0].heading;
  const head = p.sections[0].heading.replace(/\s*\([^)]*\)\s*/g, " ").trim();
  return `${head}: ${first.split(/(?<=[.!?])\s/)[0] || first}`.slice(0, 220);
}
/** A frontmatter field as it is written (a one-line value or an indented block), or "". */
function rawField(fmText, key) {
  const lines = fmText.split(/\r?\n/), i = lines.findIndex((l) => l.startsWith(key + ":"));
  if (i < 0) return "";
  const out = [lines[i]];
  for (let j = i + 1; j < lines.length && /^(\s+|- )/.test(lines[j]); j++) out.push(lines[j]);
  return out.join("\n");
}
const yamlStr = (s) => (/^[\w][\w .,;()'/-]*$/.test(s) && !/: /.test(s) ? s : JSON.stringify(s));

function apply(P, pl) {
  if (!pl.parts.length) throw new Error("nothing to move: no dated section, and no --own given");
  const clash = pl.parts.find((p) => p.clash);
  if (clash) throw new Error(`a page named ${clash.name} already exists and was not made by splitting ${pl.name}; nothing was changed`);
  const t = L.today(), dir = path.dirname(pl.f), eol = L.eolOf(fs.readFileSync(pl.f, "utf8"));
  const title = String(pl.fm.title || pl.name);
  const entries = [];
  for (const p of pl.parts) {
    if (p.existing) {
      // A second split: add the sections to the part an earlier split made, and keep its own title and tldr.
      const raw = fs.readFileSync(p.existing, "utf8"), pe = L.eolOf(raw);
      let body = raw.replace(/\r\n/g, "\n").replace(/^updated:.*$/m, `updated: ${t}`).replace(/\s+$/, "");
      body += "\n\n" + p.sections.map((s) => textOf(s.lines) + "\n").join("\n");
      fs.writeFileSync(p.existing, body.replace(/\n{3,}/g, "\n\n").replace(/\n/g, pe));
      const old = L.fmOf(L.stripBom(raw)).fm;
      entries.push({ name: p.name, tldr: String(old.tldr || ""), status: String(old.status || pl.fm.status || "draft"), added: true });
      continue;
    }
    const tldr = tldrOf(p, pl.name);
    const fmLines = ["---", `title: ${yamlStr(`${title}: ${p.kind === "history" ? "history" : p.sections[0].heading.replace(/\s*\([^)]*\)\s*/g, " ").trim()}`)}`,
      `type: ${pl.fm.type || "concept"}`, `status: ${pl.fm.status || "draft"}`, `confidence: ${pl.fm.confidence || "medium"}`, `created: ${t}`, `updated: ${t}`,
      ...[rawField(pl.fmText, "valid_until"), rawField(pl.fmText, "sources"), rawField(pl.fmText, "tags")].filter(Boolean), `tldr: ${yamlStr(tldr)}`, "---"];
    const intro = `Part of [[${pl.name}]], moved out on ${t} to keep that page short.${p.kind === "history" ? " Dated updates, in the order they were written." : ""}`;
    fs.writeFileSync(path.join(dir, p.name + ".md"), [...fmLines, "", intro, "", ...p.sections.map((s) => textOf(s.lines) + "\n")].join("\n").replace(/\n/g, eol));
    entries.push({ name: p.name, tldr, status: pl.fm.status || "draft" });
  }
  // The hub: same frontmatter (updated today), its summary, then the parts, then the sections it keeps.
  const fmText = /^updated:/m.test(pl.fmText) ? pl.fmText.replace(/^updated:.*$/m, `updated: ${t}`) : pl.fmText.replace(/\r?\n---$/, `\nupdated: ${t}\n---`);
  const oldParts = pl.hubSections.find((s) => /^parts\b/i.test(s.heading));
  const partLines = [...(oldParts ? oldParts.lines.slice(1).filter((l) => l.trim()) : []), ...entries.filter((e) => !(oldParts && oldParts.lines.some((l) => l.includes(`[[${e.name}]]`)))).map((e) => `- [[${e.name}]] - ${e.tldr}`)];
  const kept = pl.hubSections.filter((s) => s !== oldParts).map((s) => textOf(s.lines) + "\n");
  const hub = [fmText, textOf(pl.pre) ? textOf(pl.pre) + "\n" : "", "## Parts", ...partLines, "", ...kept].join("\n").replace(/\n{3,}/g, "\n\n");
  fs.writeFileSync(pl.f, hub.replace(/\n/g, eol));
  // Links to a moved section ([[page#Heading]]) now point to the part that holds it.
  const moved = new Map(pl.sections.filter((s) => s.to !== "keep").map((s) => [fold(s.heading), s.to]));
  for (const g of L.wikiPages(P)) {
    const before = fs.readFileSync(g, "utf8");
    const after = before.replace(new RegExp(`\\[\\[${pl.name.replace(/[-]/g, "\\-")}#([^\\]|]+)`, "g"), (all, h) => (moved.has(fold(h)) ? `[[${moved.get(fold(h))}#${h}` : all));
    if (after !== before) fs.writeFileSync(g, after);
  }
  // The index lists each part right after the page it came from.
  const idx = path.join(P.wiki, "index.md");
  if (fs.existsSync(idx)) {
    let it = fs.readFileSync(idx, "utf8");
    const lines = entries.filter((e) => !it.includes(`[[${e.name}]]`)).map((e) => `- [[${e.name}]] - ${e.tldr} (${e.status})`);
    const re = new RegExp(`^- \\[\\[${pl.name.replace(/-/g, "\\-")}\\]\\].*$`, "m");
    if (lines.length) it = re.test(it) ? it.replace(re, (l) => [l, ...lines].join(L.eolOf(it))) : it.trimEnd() + L.eolOf(it) + lines.join(L.eolOf(it)) + L.eolOf(it);
    if (lines.length) fs.writeFileSync(idx, it);
  }
  const after = L.tokensEst(fs.readFileSync(pl.f, "utf8"));
  fs.appendFileSync(path.join(P.wiki, "log.md"), `\n## [${t}] refactor | split ${pl.name}\nMoved ${pl.sections.length - pl.hubSections.length} section(s) into ${entries.map((e) => `[[${e.name}]]`).join(", ")}; [[${pl.name}]] went from ~${pl.tokens} to ~${after} tokens and lists them under "## Parts". Approved by the user.\n`);
  return { entries, after };
}

/** Pages over size.maxPageTokens, biggest first (for the session-start cue, the edit hook and the review). */
function longPages(P, files = null) {
  const limit = L.config(P).size.maxPageTokens;
  if (!limit) return [];
  const out = [];
  for (const f of files || L.wikiPages(P)) {
    try { const n = L.tokensEst(fs.readFileSync(f, "utf8")); if (n > limit) out.push({ name: path.basename(f, ".md"), tokens: n, limit }); } catch {}
  }
  return out.sort((a, b) => b.tokens - a.tokens);
}

function run(argv) {
  const P = L.paths(L.vaultDir(argv));
  const name = L.positional(argv, ["--keep", "--own"])[0];
  if (!name) {
    const long = longPages(P);
    console.log(long.length ? `Pages over the ${long[0].limit}-token limit (size.maxPageTokens):\n${long.map((x) => `- ${x.name}: ~${x.tokens} tokens (plan: hippo split ${x.name})`).join("\n")}` : "No page is over the size limit.");
    return;
  }
  let pl;
  try { pl = plan(P, name, { keep: L.opt(argv, "--keep"), own: L.opt(argv, "--own") }); } catch (e) { console.error(e.message); process.exit(1); }
  if (pl.unused.length) { console.error(`no section heading starts with: ${pl.unused.join(", ")} (headings: ${pl.sections.map((s) => s.heading).join(" | ")})`); process.exit(1); }
  if (L.flag(argv, "--apply")) {
    try {
      const r = apply(P, pl);
      const nw = r.entries.filter((e) => !e.added).map((e) => e.name), add = r.entries.filter((e) => e.added).map((e) => e.name);
      console.log(`split [[${name}]]: ~${pl.tokens} -> ~${r.after} tokens; ${[nw.length ? "new: " + nw.join(", ") : "", add.length ? "added to: " + add.join(", ") : ""].filter(Boolean).join("; ")}. Index and log updated. Show the diff before committing.`);
      console.log(require("./after").report(P, [name, ...r.entries.map((e) => e.name)]));
    } catch (e) { console.error(e.message); process.exit(1); }
    return;
  }
  console.log(`Plan to split [[${name}]] (~${pl.tokens} tokens, limit ${pl.limit}). Nothing changes until --apply.`);
  console.log(`- [[${name}]] keeps its summary${pl.hubSections.length ? " and: " + pl.hubSections.map((s) => s.heading).join(" | ") : ""} -> ~${pl.hubTokens} tokens${pl.hubTokens > pl.limit ? "  (still over: move a big section with --own)" : ""}`);
  for (const p of pl.parts) console.log(`- ${p.existing ? "add to" : "new"} [[${p.name}]] (~${p.tokens} tokens${p.tokens > pl.limit ? ", over the limit: give its biggest section --own" : ""}${p.clash ? ", NAME TAKEN: rename or skip" : ""}): ${p.sections.map((s) => s.heading).join(" | ")}`);
  if (!pl.parts.length) console.log("No section would move: name sections with --own \"<heading start>\" to give them pages of their own.");
  console.log(`Section sizes: ${pl.sections.map((s) => `${s.heading.slice(0, 40)} ~${L.tokensEst(textOf(s.lines))}`).join(" | ")}`);
  console.log(`Adjust with --keep "<heading start>,..." and --own "<heading start>,...", then add --apply once the user agrees.`);
}
module.exports = { plan, apply, longPages, parse, run };
if (require.main === module) run(process.argv.slice(2));
