# Hippocampus reference

Everything the [README](../README.md) leaves out: what each part does, every command and every setting. Design notes and research are in [design.md](design.md).

## Contents
- [The five kinds of memory](#the-five-kinds-of-memory)
- [How a session flows](#how-a-session-flows)
- [Why it is cheap](#why-it-is-cheap)
- [It speaks up at the right moment](#it-speaks-up-at-the-right-moment)
- [Why it is safe to keep learning](#why-it-is-safe-to-keep-learning)
- [Reviewing what it learned](#reviewing-what-it-learned)
- [Install options](#install-options)
- [Use it from other assistants](#use-it-from-other-assistants)
- [Commands](#commands)
- [Configuration](#configuration)

## The five kinds of memory
| Memory type | What it holds | Where it lives |
|---|---|---|
| Semantic | facts, decisions, lessons, sources | `wiki/` (curated Markdown pages) |
| Episodic | what happened in each session | `episodes/` + Claude Code transcripts |
| Prospective | things to remember to do | `open-loops.md` |
| Procedural | how you like to work, and the steps of tasks you repeat | your `CLAUDE.md`, rules and skills (changed only with your approval), and `procedure` pages in `wiki/procedures/` |
| Working | the current conversation | the context window (protected during `/compact`) |

Like the brain's hippocampus, it **consolidates during "sleep"**: when a session ends, a small model reads a redacted copy of it and writes a short episode plus *candidate* lessons, to-dos and page proposals into a quarantine. It also **reviews what you already know**: the few wiki pages closest to the session are checked against it, and any page the session contradicts becomes a *correction* candidate. You review them (`/brain inbox`) and only what you accept becomes knowledge.

## How a session flows
1. **Start:** the SessionStart hook prints the cue and, in the background, consolidates any session that was missed.
2. **Work:** Claude reads the vault only when needed (`/brain`, `hippo find`). Reminders with `@when:` appear when their word comes up; before a command a matching lesson is named; after a failing command a known error brings back its fix. Optional prompt hints point to relevant pages and similar past sessions.
3. **Compact:** the PreCompact hook keeps decisions, corrections and loops in the summary.
4. **End:** the SessionEnd hook starts `sleep` in the background (it returns in milliseconds). Sleep also checks the closest wiki pages against the session and flags contradictions, records which lessons the session confirmed, broke or showed wrong, proposes updating or closing an open loop instead of adding it again, and archives lessons that have gone unconfirmed too long.
5. **Later:** you review candidates in one exchange (`/brain inbox`); accepted ones become pages, lessons or loops. `metrics` tracks the acceptance rate. If you turn on auto-accept, sleep may also accept a few new lessons, known errors and dead ends by itself once that rate is 80% or more over 20+ reviews.

## Why it is cheap
- **Only a tiny cue is loaded automatically** (open loops, your last session in this project, pending reviews): about 100-300 tokens, hard-capped. Open loops come in this order: those overdue or due within a week (`@due:`), then those whose `@when:` matches the project, then those tagged with the project, then the rest, newest first within each group. When the list leaves loops out, one of them older than a week comes back as an extra line, a different one each hour, so an old to-do is never forgotten. A tag also covers the repos whose names start with it and a dash, so `(qu-hay)` counts in `qu-hay-web` and `qu-hay-api` (dead ends work the same way). The wiki is read on demand, one-line summary (`tldr`) first.
- **Consolidation runs once per session, on the smallest model, with caps** (default $0.15 per run, $0.50 and 12 runs per day). Sessions with fewer than 3 prompts are skipped. Every model call counts toward the caps, even one whose answer was unusable, and a session that fails twice is not retried until it grows (or you pass `--force`).
- **A file is not read twice for nothing.** Claude Code reloads a whole file each time it is read again, even unchanged (it stopped sending a short "unchanged" note in version 2.1.317). The read guard stops the second read of a file whose content hash is the same, once; if Claude reads it again anyway, it goes through, since the copy may have left its context. Compaction or `/clear` starts over, and each subagent has its own count. `metrics` shows how many reads it stopped and the tokens that saved. Set `"readGuard": { "enabled": false }` to turn it off.
- **Deduplication is deterministic first** (word overlap against existing pages, open and done loops, candidates still waiting for review, and what you rejected before), so no tokens are spent on it. Sleep also sees the project's open loops and the closest things you rejected, so it proposes updating or closing a loop (`[loop-update]`) instead of the same loop again, and never re-proposes what you refused (the approach Mem0 takes: compare with the closest memories, then add, update or leave alone).
- **Search is built in and costs no tokens**: `hippo find` ranks pages with BM25 (field-weighted, accent- and plural-tolerant), so Claude opens one or two pages instead of reading many.
- **`/compact` keeps what matters**: a PreCompact hook tells the summarizer to keep decisions, corrections, open loops, and approaches tried and dropped with why.
- **Lessons earn their place** (a score like ExpeL's): each time a session applies a lesson it gets a confirmation and ranks higher in `find`. When a lesson's mistake happens again, it is counted as broken, not confirmed; broken twice, sleep proposes a reminder before the command that led to it (`[lesson-trigger]`). Each session that shows a lesson wrong takes a point off (it starts at 2, +1 per confirmation); at 0 sleep proposes archiving it (`[lesson-archive]`). Lessons no session confirms for 120 days are archived, so the memory stays small.
- **Procedures, not a skill each**: steps of a task that worked and will be repeated (a deploy, a release) become a `procedure` page, found through `/brain` like any page, because every skill's description is loaded into every session. When a repo already documents the steps (`DEPLOY.md`, a runbook), the proposal says so and the page links to it instead of copying. `metrics` names procedures opened often enough (`procedures.skillAfter` times in `windowDays`) to be worth a skill of their own, which Claude writes only with your yes, as a short pointer to the page.
- **A size alarm**: `hippo lint` warns when a page passes ~3,000 tokens or the wiki grows bigger than its sources in `raw/`.
- **`hippo bench` measures it**: over your golden questions it compares the tokens Claude reads with memory, with only the index, and with no memory, and checks that search finds the right page. That run is free; `--live` also asks the small model each question with and without memory. The golden-questions page is the answer key (it names every question and the page that answers it), so search, prompt hints, sleep's page review and `memory_find` leave it out unless you search for "golden".
- `hippo metrics` shows the real cost of all of this, so you can check rather than trust. It also measures how much of your recent sessions sleep leaves out (it reads at most `sleep.inputChars` and cuts the middle), and how many of your messages and error-like lines that part holds, without calling a model.

## It speaks up at the right moment
Memory you have to ask for is memory you forget to ask for. These run as hooks, cost no model calls, show each item once per session (again after `/compact` or `/clear`, which drop it from Claude's context), and never block anything (the read guard, which stops a repeated read of an unchanged file once, is the one hook that can):
- **Before you repeat a mistake:** before a shell command (Bash, or PowerShell on Windows), a lesson whose `triggers:` appear in it (for example `triggers: [git push --force]`), or that matches it strongly, is named with its one-line summary.
- **A known error brings back its fix:** list solved errors in `known-errors.md` (`- error: ... | fix: ...`, or `hippo errors add`). When a command fails with one of them, or you paste one into your message, Claude is reminded of what fixed it. Numbers, paths and quotes are ignored, so the same error on another port still matches. Sleep proposes new ones as `[known-error]` candidates. Each new line ends with `| added: YYYY-MM-DD`, and `hippo decay` lists one older than 180 days that no failing command, prompt, search or other assistant brought up in that time, so you can check the fix still works. When a session fixes a listed error another way, sleep proposes a `[known-error-update]` with the old and the new fix, so a fix that stopped working is not shown forever.
- **Dead ends:** `dead-ends.md` lists approaches tried and dropped, one per line `- YYYY-MM-DD (project) <what was tried> | why: <why it did not hold>` (or `hippo deadends add "<tried>" --why "<why>" --project <name>`). The cue at session start shows the latest two for the project (its git repository, so working in `repo/src` still counts as `repo`; your home folder is no project; a session started there takes its project from the one repo whose files it edited, when sleep tags what it proposes), and a command or prompt that names most of what was tried (at least 3 of its words, or both words of a two-word dead end, and 60% of them) adds one line before you try it again. `hippo find` lists matching dead ends, known errors and open loops under the pages, `hippo decay` lists dead ends older than 180 days that no hook, search or other assistant brought up in that time, and other assistants look them up with `memory_dead_ends`. It is a hint, not a ban: the reason may no longer hold. Sleep proposes new ones as `[dead-end]` candidates, only for something a session actually tried or relied on and then dropped, never for an option it only weighed; accepting one adds the line. Sleep also sees the listed dead ends of the project and of the repos the session worked in, and when a session shows one no longer holds it proposes a `[dead-end-remove]`; accepting removes the line. Turn it off with `"deadEnds": { "enabled": false }`.
- **Reminders with a trigger:** an open loop with `@when:nginx` (a word), `@when:"deploy prod"` (a phrase) or `@when:src/cache.js` (a path) stays out of the cue until that project folder, your prompt, a command, or a file Claude reads or edits mentions it.
- **Due dates:** add `@due:2027-01-01` to an open loop. From a week before (`cue.dueDays`), it goes to the top of the cue as `[due in 5 days]`, then `[overdue by 2 days]`, even if it also waits for a `@when:` trigger; other assistants see it the same way, and `hippo decay` lists overdue loops. A date that is not real is reported by `hippo lint`.
- **Repeating loops:** add `@every:week` (or `day`, `month`, `year`, `2w`, `3d`, `6m`) to a loop that comes back, such as a weekly backup. When it is closed, the next copy is added with `@due:` one interval after the day it was closed: at once by a loop update, and at the next session start when Claude or you closed it by hand. Each closed loop gives one copy, and its `@every` becomes `@repeated`, so editing the new copy never brings another. To stop a repeat, close it as `dropped YYYY-MM-DD` or remove `@every` from the open copy. `hippo lint` reports a repeat it can't read.
- **Snooze:** add `@after:2027-01-10` to a loop for "not now". Until that day it stays out of the session-start cue (whose header counts it as snoozed), its `@when:` reminders stay quiet, and `hippo decay` and the review skip it; other assistants see it last, as `[snoozed until 2027-01-10]`. A loop update keeps the snooze, and `hippo lint` reports a date that is not real.
- **Due days in the text:** a loop with no `@due:` whose text names a day ahead ("the law needs it from 2027-01-01") gets that day offered as its due day: the cue names the soonest such loop once, and `hippo decay` lists them all.
- **Done by a commit:** when a `git commit`, `git merge` or `gh pr merge` lands (git's own `[branch 1a2b3c4]`, `Fast-forward` or `Merge made by` line, or gh's "merged pull request"; "nothing to commit" says nothing) and its message or branch name shares words with an open loop's action (the loop up to its first colon or full stop: at least `loops.minTerms` words, and `loops.minCoverage` of the shorter side), a short note names the loop; inside a project, loops tagged with another project are left out. The note lets Claude ask you once whether to close it. Nothing is closed on its own; `"loops": { "commitCheck": false }` turns the note off.
- **Plan check:** when Claude leaves plan mode, the plan is matched against your dead ends, lessons, known errors and `@when:` reminders (word matching, no model call). Anything that fits comes back as a short note before any code is written, so a plan that repeats something already tried is caught early. `guard.planCheck: false` turns it off.
- **Long pages:** a page over `size.maxPageTokens` costs that much every time it is read. The session-start cue names it (from the weekly lint report), and an edit to it gets a short note, so Claude offers a split once. `hippo split <page>` shows the plan without a model call: dated sections move to `<page>-history`, `--own "Heading"` gives a section a page of its own and `--keep "Heading"` keeps it. A second split of the same page adds the new sections to the parts the first one made. With `--apply` (after your yes) it writes the parts, leaves a short hub with a `## Parts` list, adds the index lines and a log entry, and points `[[page#Heading]]` links at the new part.
- **"You solved something like this":** with prompt hints on, a prompt that matches a past session adds one line with its date, title and outcome.
- **Lesson packs:** `hippo pack export` writes your lessons to one JSON file with private text, secrets, emails and home paths removed (lessons marked `share: false` stay home). `hippo pack import` puts someone else's lessons in your review queue, never straight into your wiki.
- **A map:** `hippo map` writes one offline HTML page with every page and link, and lists orphans, hubs, broken links and overloaded pages.

## Why it is safe to keep learning
Memory that is loaded into every session is an attack surface (a poisoned note becomes a permanent instruction). So:
- **Nothing auto-generated is ever auto-loaded or promoted.** Candidates stay quarantined until you decide. The one exception is auto-accept, which you have to turn on, which waits until you have trusted most of what sleep proposed, and which only ever writes draft lessons, known errors and dead ends, never anything in a `CLAUDE.md`, rule or skill (see [Reviewing what it learned](#reviewing-what-it-learned)).
- Anything you write between **`<private>` and `</private>`** is removed when a transcript is read, so it never reaches the consolidating model, an episode, a candidate or `recall` (an unclosed `<private>` hides the rest of that message). The PreCompact hook also asks the summary to leave it out.
- Transcripts are read **without tool inputs or outputs** (where most secrets and untrusted web text live), and are **redacted** (tokens, keys, database URLs, emails) before any model sees them.
- The model that consolidates runs **with no tools and no session persistence**, and its output is scanned for instruction-like and invisible text.
- `raw/` is append-only (git pre-commit hook), and `hippo lint` / `hippo scan` check for secrets and hidden Unicode.
- Imported lesson packs are treated like any untrusted text: quarantined as candidates, duplicates skipped, instruction-like text flagged.
- Forgetting **archives, never deletes**, one page at a time, with your approval and an undo. The one automatic case is a lesson no session has confirmed for `lessons.archiveDays`; it is logged, mentioned in the next cue, and restored with `hippo decay --restore <name>` (or set `lessons.autoArchive` to false).

## Reviewing what it learned
Episodes (what happened in each session) are written and searchable with no review at all: `recall` and the "you solved something like this" hint use them from day one. What waits for you is what would change your wiki: lessons, page proposals, corrections, open loops and known errors.

- `/brain inbox` is one short exchange: Claude reads every candidate, proposes a verdict for each in one numbered list, and you answer once ("ok", or "ok but not 3"). Claude then drafts the accepted pages together and records the rest in one command. The notes you jotted in `inbox.md` come in the same list (make a lesson, a loop, a source to ingest, or keep), and the session-start cue says how many were added since the last review: the review ends with `hippo candidates done`, so a note you keep is not counted again (recording a decision on a candidate does the same). `hippo find` lists a matching note too, as an unreviewed one until then and as a kept one after. The reading happens in a separate context (the read-only `brain-review` skill), so the candidates and the pages they touch do not fill your conversation; only the list comes back. `/brain lint` uses the same skill for its semantic pass.
- `hippo candidates tidy` sorts the pending queue before a review, without a model call and without deciding anything: first what is already covered (an open loop, a wiki page, something you rejected before), then groups that say nearly the same thing (keep the newest), then the rest.
- `hippo candidates accept <id> <id>...` and `reject <id> <id>... --note ...` record several decisions at once. If any id is unknown or already decided, nothing is recorded. Accepting a one-line kind makes its edit: an `[open-loop]` adds it to `open-loops.md` with its date and project, a `[known-error]` or `[dead-end]` adds its line, a `[known-error-update]` replaces the fix of a listed error, a `[dead-end-remove]` removes one, a `[loop-update]` rewrites or closes that loop, a `[lesson-trigger]` adds the trigger (`--trigger "<command>"` to use another), a `[lesson-archive]` archives the lesson.
- The session-start cue counts pending candidates. Once the oldest has waited `review.nudgeDays` (7 by default), it asks Claude to offer that quick review once, at a natural pause (0 turns this off).
- `hippo metrics` shows your acceptance rate, overall and by kind.
- **It learns from your reviews.** Once you have decided at least `review.minKindDecisions` (20) candidates of one kind and kept fewer than `review.minKindRate` (30%) of them, sleep holds that kind back: the model is told you keep few of them, and of what it proposes only one per session is kept, and only one your own words in the session back (say you asked for that follow-up). `hippo metrics` and `candidates stats` show the rate per kind and which kinds are held back; `"review": { "learnFromReviews": false }` turns this off. Auto-accepted items do not count (taking one back counts as a rejection), and neither do expired ones.
- **Each candidate says where it came from.** Its `origin:` line is `user` (your own words in the session back it), `session` (worked out during the session) or `outside` (the session read a web page, another MCP server's results or a network command such as `curl`, and your words do not back it). Sleep records only which kinds of tool were used, never what they returned. `candidates list` marks outside ones, the review checks them against the source first, and auto-accept never takes one.
- **Old candidates expire.** A candidate nobody reviewed for `review.expireDays` (30) leaves the queue when sleep runs, so an old backlog does not bury new ones. It counts as neither accepted nor rejected, and is not treated as refused: a later session may propose it again. `hippo candidates list --expired` shows them, `hippo candidates undo <id>` brings one back (or accept or reject it directly), `hippo candidates expire [--dry-run]` runs the expiry now, and `0` turns it off.

**Auto-accept (off unless you turn it on).** With `"review": { "autoAccept": true }`, once you have reviewed 20 candidates yourself and accepted at least 80% of them, sleep accepts up to 3 new lessons, known errors and dead ends per run without asking. A lesson becomes a draft page (`status: draft`, `confidence: low`, tagged `auto-accepted`) listed in the index, and `lint` reminds you to link it from a related page when you confirm it; a known error becomes a line in `known-errors.md`, and a dead end a line in `dead-ends.md` (undo removes it). It never accepts a correction, an open loop, a page proposal, an imported lesson, a possible duplicate, an outside-origin candidate, or anything from a session whose output had instruction-like, invisible or secret-looking text: those always wait for you. The next session-start note names what was accepted, and `hippo candidates undo <id>` takes one back (the page is archived, not deleted). An undo counts as a rejection, so if auto-accepted items turn out poor, your rate drops below the bar and auto-accept stops by itself. Auto-accepted lessons that no session confirms are archived after `lessons.archiveDays`, like any other lesson. `hippo candidates auto [--dry-run]` shows whether it is on and what it would accept now.

## Install options
**As a Claude Code plugin (recommended).** Inside Claude Code:
```
/plugin install hippocampus --marketplace Jcmouy/hippocampus
```
On older versions use two steps: `/plugin marketplace add Jcmouy/hippocampus`, then `/plugin install hippocampus@hippocampus`. Restart Claude Code and say "set up my memory vault": the `brain` skill creates the vault (default `~/brain`). To keep it elsewhere, set the plugin's **Vault folder** option in `/config`. With the plugin the skill is `/hippocampus:brain`; updates come with `/plugin update`.

**Manual install** (no plugin system, or to hack on the code):
```bash
git clone https://github.com/Jcmouy/hippocampus.git
cd hippocampus
node bin/hippo.js init ~/brain          # creates your vault (a separate, private folder); add --language Spanish for notes in Spanish
node bin/hippo.js install --vault ~/brain
node bin/hippo.js doctor --vault ~/brain
```
On Windows (PowerShell) use `$HOME\brain` instead of `~/brain`. Restart Claude Code. To update later: `git pull`, then run the same `install` line again, since the skills are copies (`hippo doctor` says when they are out of date). Optional: `npm link` inside the repo gives you a `hippo` command. Use one install method, not both (`hippo doctor` warns if both are active).

Flags for `hippo install`:

| Flag | Effect |
|---|---|
| `--auto-memory` | stores Claude Code's own auto memory inside the vault (`<vault>/memory`, via `autoMemoryDirectory`) so it is versioned too |
| `--keep-transcripts 180` | keeps session transcripts longer (`cleanupPeriodDays`), so `recall` can search further back |
| `--prompt-hint` | turns on just-in-time hints: when a prompt strongly matches wiki pages, one or two page names are added (120 tokens at most) |
| `--shell-form` | writes hooks as shell commands, for Claude Code versions without exec-form hooks |
| `--dry-run` | prints the resulting `settings.json` without writing it |

`install` backs up `~/.claude/settings.json`, merges its hooks without touching yours, and is safe to re-run. `hippo uninstall` removes only its own hooks. It never edits a `CLAUDE.md`; it prints a 3-line snippet you can add after reading it.

## Use it from other assistants
```bash
hippo connect codex          # or cursor, vscode, gemini, claude-desktop, claude-code
```
`connect` prints the exact MCP setup for that client (the command, or the config block and where it goes) with your vault's path filled in, plus a short block for the client's instructions file (`AGENTS.md`, `GEMINI.md`...) so the memory is used without asking. It writes nothing. The server also sends those instructions itself to clients that read them. There, the memory can be searched and read; learning from sessions, the session-start cue and the reminders need Claude Code's hooks. Details: [docs/other-assistants.md](other-assistants.md).

The MCP server is **read-only**: `memory_find`, `memory_read_page`, `memory_recall`, `memory_open_loops` (pass `context`, such as a project folder or command, to see which triggered reminders apply; lists the loops in the same order as the cue, 15 at most unless `limit` says otherwise, 0 for all) `memory_known_errors` (pass an error message to get the fix that worked before) and `memory_dead_ends` (pass what you plan to try, or a project folder as `context`, to see what was already tried and dropped).

## Commands
| Command | What it does |
|---|---|
| `hippo init [dir] [--language name]` | create a vault from the template (never overwrites; in a folder that already has a wiki it adds only the missing structure, not the sample pages); `--language` sets the notes language |
| `hippo install` / `uninstall` | wire / unwire hooks and the `/brain` and `brain-review` skills |
| `hippo doctor` | check the installation |
| `hippo cue` | print the short reminder that loads at session start (what Claude sees, and its size) |
| `hippo find <terms>` | BM25 search over the wiki (name, title, aliases, tags, tldr, body) |
| `hippo recall <terms> [--project name] [--repo path]` | search episodes, past transcripts and git history; `--project` keeps the sessions that ran in that project or edited files in it |
| `hippo candidates list [--expired]\|tidy\|show\|accept\|reject\|done\|expire\|undo\|auto\|stats` | the review queue; `tidy` groups likely duplicates first; `accept` and `reject` take several ids; `done` ends a review, so the notes kept in `inbox.md` stop counting as new; `expire [--dry-run]` moves candidates unreviewed for `review.expireDays` out of the queue; `auto [--dry-run]` and `undo <id>` for auto-accept, and `undo <id>` also brings back an expired candidate |
| `hippo lint [--report] [--fix-links]` | structure, links (with "did you mean" repair), index budget, secrets, hidden text, golden questions, lines in `known-errors.md`, `dead-ends.md` or `open-loops.md` that are not in their form (the hooks would skip them) |
| `hippo decay [--apply\|--restore page]` | what to re-verify or archive, including pages that name a code file which changed after the page or is gone from its repo, open loops past their `@due:` day, open loops older than `decay.loopDays`, and open loops whose text names a day ahead but have no `@due:` |
| `hippo split [<page> [--keep "A,B"] [--own "C"] [--apply]]` | with no page, the pages over the size limit; with a page, a plan to split it into a short hub and parts (changes nothing until `--apply`) |
| `hippo metrics` | is it learning, is it used, what does it cost, how big is it |
| `hippo bench [--live [--max N]]` | token meter and search check over the golden questions (free unless `--live`) |
| `hippo sleep --catchup [--dry-run]` | consolidate finished sessions now |
| `hippo errors list\|add\|match\|check` | known errors and their fixes (`add "<error>" --fix "<fix>"`) |
| `hippo deadends list\|add\|match\|check` | approaches tried and dropped (`add "<tried>" --why "<why>" [--project name]`) |
| `hippo pack export [--out f] [--tag t]` / `pack import <file>` | share lessons without your data; imports go to the review queue |
| `hippo map [--out file]` | offline HTML map of pages and links (orphans, hubs, broken links) |
| `hippo scan [dir]` | secret / hidden-text scan of any folder |
| `hippo conflicts [--json]` | pages that give different values for the same fact (a version, port, price, date), without a model call; reads English, Spanish and Portuguese notes |
| `hippo mcp` | read-only MCP server |
| `hippo connect <client>` | how to use the vault from Codex, Cursor, VS Code, Gemini CLI or Claude Desktop (prints, writes nothing) |

All commands take `--vault <dir>` (default: `HIPPO_HOME`, then the plugin's Vault folder option, else `~/brain`). `hippo --version` prints the version. An option that takes a value (`--apply`, `--project`, `--out`, `--max` and the like) stops with an error when it has none, instead of being ignored.

## Configuration
Optional `<vault>/.hippocampus.json` (every key is optional):
```json
{
  "cue": { "maxTokens": 400, "loops": 5, "dueDays": 7, "oldLoopDays": 7 },
  "sleep": { "enabled": true, "model": "haiku", "language": "auto", "runBudgetUsd": 0.15, "maxUsdPerDay": 0.5, "maxRunsPerDay": 12, "minUserTurns": 3, "inputChars": 48000, "turnChars": 1800, "quietMinutes": 20, "reviewPages": 3, "reviewChars": 1200 },
  "promptHint": { "enabled": false, "maxTokens": 120, "minScore": 1.5, "minTerms": 2, "maxPages": 2, "episodes": true, "episodeMinScore": 2, "maxEpisodes": 1 },
  "guard": { "enabled": true, "minScore": 2.5, "minTerms": 2, "maxLessons": 1, "maxTokens": 120, "planCheck": true, "planMaxTokens": 250 },
  "knownErrors": { "enabled": true, "minCoverage": 0.8, "maxTokens": 150 },
  "deadEnds": { "enabled": true, "cue": 2, "minWords": 3, "minCoverage": 0.6, "maxHints": 1 },
  "decay": { "unusedDays": 90, "draftDays": 30, "verifiedDays": 180, "deadEndDays": 180, "knownErrorDays": 180, "loopDays": 30, "watchFiles": true },
  "index": { "maxTokens": 8000 },
  "lessons": { "review": 3, "boost": 0.1, "autoArchive": true, "archiveDays": 120, "maxArchivePerRun": 3, "noticeDays": 7, "triggerAfter": 2 },
  "readGuard": { "enabled": true, "minBytes": 2000, "maxBytes": 10000000 },
  "sleepContext": { "loops": 20, "rejected": 10, "deadEnds": 10 },
  "procedures": { "skillAfter": 5, "windowDays": 30 },
  "size": { "maxWikiToRaw": 1.0, "minWikiTokens": 20000, "maxPageTokens": 3000 },
  "loops": { "commitCheck": true, "minCoverage": 0.6, "minTerms": 2, "maxHints": 2 },
  "review": { "nudgeDays": 7, "autoAccept": false, "autoMinReviews": 20, "autoMinRate": 0.8, "autoMaxPerRun": 3, "learnFromReviews": true, "minKindDecisions": 20, "minKindRate": 0.3, "expireDays": 30 }
}
```
`language` is the language sleep writes episodes, lessons and proposals in: `"auto"` (the default) uses the language you wrote in during the session, or name one, such as `"Spanish"`. Code, commands, page names and error messages stay as they are. `reviewPages` is how many related wiki pages sleep checks against each session (0 turns the review off); `reviewChars` caps how much of each page it sees, which keeps the extra cost to a few hundred tokens. `inputChars` is how much of a session sleep reads (it cuts the middle of a longer one), `turnChars` caps each message within that, and `quietMinutes` is how long `hippo sleep --catchup` waits after a session last changed, so it does not read one that is still going. The sleep job calls `claude -p`, so it uses whatever account your Claude Code uses (subscription usage or API credit). It looks for `claude` in `CLAUDE_BIN`, then the native install (`~/.local/bin`), then npm's global folder on Windows, then your PATH; `hippo doctor` checks that same one. On Windows an npm install is started through its own program rather than the shell, so a run that times out is really stopped. Set `"sleep": { "enabled": false }` to turn learning off.

`cue.maxTokens` caps the session-start cue and `cue.loops` is how many open loops it lists; over the cap it lists fewer loops first, and its last line (how to search the memory) is always kept. `cue.dueDays` is how close a `@due:` day must be for a loop to go to the top (overdue ones always do); `cue.oldLoopDays` is the age after which a loop the list leaves out can be added as one extra line, a different one each hour, this project's first (0 turns that off). `loops.commitCheck` turns the done-by-a-commit note on or off; `loops.maxHints` is how many loops one commit can name. `decay.loopDays` is the age at which `decay` lists an open loop with no due day ahead. `guard.planCheck` turns the plan check on or off, and `guard.planMaxTokens` caps it. `guard` controls the reminder before a command (a lesson's `triggers:` always count; otherwise the match must reach `minScore` with `minTerms` words). `knownErrors.minCoverage` is the share of an error's words that must appear in the output. `deadEnds.cue` is how many of the project's dead ends the session cue shows; a command or prompt must contain `minWords` of what was tried and `minCoverage` of its words. Dead-end hints and triggered reminders (`@when:`) are always on, because each is a line you accepted or wrote; page and past-session hints need `promptHint.enabled`.

`readGuard` stops re-reads only of files between `minBytes` and `maxBytes` (a small file costs little to read again). `decay.deadEndDays` is the age at which `decay` lists a dead end to re-check, unless a hook, `hippo find` or another assistant brought it up in that time. `sleepContext.loops`, `rejected` and `deadEnds` are how many open loops, past rejections and dead ends sleep shows the model (about 700 tokens at most; 0 turns any of them off). `decay.knownErrorDays` does the same for a known error, counted from the `added:` date at the end of its line (lines written before 0.8.6 have none and are never listed); 0 turns either check off. `lessons.triggerAfter` is how many times a lesson's mistake must happen again before sleep proposes a trigger. `decay.watchFiles` makes `decay` check the code files a page names (a relative path such as `src/lib/cart.ts`) in the vault's git repo and the repos your sessions ran in: a page is listed when such a file changed after the page's `updated:` date, or is gone from its repo (a file removed on the day of the page's last update counts only when the page's last commit in the vault came before the removal). Lessons are left out: the file a lesson names is where its mistake was seen, and sessions confirm or break lessons. When more than one repo has the file, the page has to name the repo, and a path that was never in a known repo (an example) is skipped. A path written the Windows way (`src\lib\cart.ts`) counts as the same file. The same check runs in two other places: when Claude opens such a page, the read hook adds a note (once per session) to check the code before relying on the page (`memory_read_page` puts the same note first, and `hippo metrics` counts the notes shown), and when a session edited a file a page names, sleep shows that page to the model first, so it can propose a correction if the page no longer matches (a page that names a project only counts files edited in that project). Only the paths of edited files are read from the transcript, never what was written. `false` turns all of it off.

`lessons.review` is how many existing lessons sleep shows the model so it can say which ones the session confirmed, broke or showed wrong; `boost` is how much each confirmation (up to 5) raises a lesson in `find`. `size.maxWikiToRaw` is the wiki-to-sources ratio that triggers the alarm (checked only once the wiki passes `minWikiTokens` and `raw/` has something); 0 turns a check off. `review.nudgeDays` is how long candidates wait before the cue asks Claude to offer a review (0 turns it off). `review.autoAccept` and the three `auto...` keys control auto-accept (`autoMinRate` cannot go below 0.5 and `autoMaxPerRun` above 10; other values fall back to the defaults); `minKindDecisions`, `minKindRate` and `learnFromReviews` control learning from your reviews (`minKindDecisions` at least 5, `minKindRate` at most 0.9), and `expireDays` the expiry of unreviewed candidates (see [Reviewing what it learned](#reviewing-what-it-learned)). `hippo bench --live` spends real usage, counts toward sleep's daily cap, and asks at most 3 questions unless you pass `--max`.

Weekly lint without a session: on Windows run `scripts/install-weekly-lint.ps1`; on macOS/Linux add a cron line such as `0 9 * * 1 node /path/to/hippocampus/bin/hippo.js lint --report --quiet --vault ~/brain`. The session-start hook also refreshes a report older than 7 days.
