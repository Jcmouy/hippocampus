# Design and research

Hippocampus aims at one goal: **a memory that keeps learning without losing things and without costing many tokens.** Every choice below trades toward that goal; the research behind each is linked.

## 1. Load little, retrieve on demand
Claude Code loads `CLAUDE.md` files and the first 200 lines or 25 KB of auto memory's `MEMORY.md` into every session, and its docs recommend keeping each `CLAUDE.md` under about 200 lines because longer files cost context and reduce adherence ([Claude Code memory docs](https://code.claude.com/docs/en/memory)). Research on agent memory reaches the same conclusion from the other side: retrieve a few highly relevant passages rather than loading long histories, budget tokens explicitly, and skip retrieval when a request doesn't need it, because attention dilutes across long contexts ([Memory for Autonomous LLM Agents, arXiv 2603.07670](https://arxiv.org/abs/2603.07670)).

So the only automatic context is the **cue** (capped at `cue.maxTokens`, default 400; typically 100-300). Everything else is pulled: `wiki/index.md` lists one line per page, every page starts with a one-sentence `tldr`, and Claude opens the fewest pages that answer. The lint warns when the index passes its token budget, which is the signal to split it or add a search engine (see [ideas](ideas.md)).

## 2. Compile knowledge once (the LLM Wiki pattern)
Instead of re-reading raw documents on every question, sources are compiled once into small, linked pages that Claude maintains: raw sources are immutable, the wiki is Claude-owned, and a schema file (`CLAUDE.md` in the vault) defines the workflows ingest, query and lint ([Karpathy, LLM Wiki](https://gist.github.com/karpathy/442a6bf555914893e9891c11519de94f)). Provenance is mandatory (`sources:`), inferences are labelled, and contradictions are recorded rather than overwritten.

## 3. Typed memory stores
Separating working, episodic, semantic, procedural and prospective memory (the CoALA taxonomy, after Tulving) lets each store have its own write rules, lifetime and retrieval path. The table in the reference (docs/reference.md) shows where each lives. Prospective memory (open loops) is the one most assistants lack, and it is what makes "remember to rotate that token" survive a week.

## 4. Consolidation in "sleep", into a quarantine
The survey above recommends filtering low-signal content on write, keeping raw records at full fidelity outside the prompt, periodic consolidation of recurring episodes into semantic knowledge during idle time, and a *probation buffer* where new memories are verified and deduplicated before promotion. It also reports the main failure modes of automatic consolidation: summarization drift, self-reinforcing wrong reflections, and over-generalised lessons.

Hippocampus therefore:
- consolidates **after** a session ends (SessionEnd hook, detached, because SessionEnd hooks share a 1.5 s budget per the [hooks reference](https://code.claude.com/docs/en/hooks)), with a catch-up at the next session start;
- keeps raw transcripts and permanent episodes, so nothing depends on one summary;
- writes lessons, loops and page proposals only to `inbox/auto/` (the probation buffer), deduplicated against existing pages and loops without spending tokens;
- promotes only by human decision, logs every decision, and tracks the acceptance rate. The first rung of an "autonomy ladder" is opt-in auto-accept (`review.autoAccept`): only after 20+ of the user's own reviews at 80%+ acceptance, only for new lessons (as low-confidence drafts), known errors and dead ends, a few per run, each named in the next cue and undoable. An undo counts as a rejection, so the permission is withdrawn by the same measure that granted it, and the drift and over-generalisation risks above are bounded by the draft status and by lesson decay. Anything auto-loaded (CLAUDE.md, MEMORY.md, rules, skills) never changes automatically.

## 4b. Reconsolidation: sleep also reviews what is already known
In people, recalling a memory makes it editable again, which is how old memories get updated. Hippocampus copies the useful part: during sleep, BM25 picks the few wiki pages closest to the session (`reviewPages`, default 3), and a capped excerpt of each (`reviewChars`) goes to the model as marked reference data. If the session clearly contradicts one of those pages, the model may file a `[correction]` candidate; corrections for pages it was not shown are dropped. The page itself is never edited: you verify and decide in `/brain inbox`. Anthropic reports that a consolidation ("dreaming") step raised accuracy over long runs and that a curated wiki plus search beat search alone while using fewer tokens ([components of agent memory](https://anthropic.com/engineering/components-of-agent-memory)); the same write-up notes that unchecked wikis grow and drift, which is why corrections stay candidates.

## 4c. Reinforcement: lessons have to keep earning their place
Sleep also shows the model the few existing lessons closest to the session and asks which ones the session applied or proved right; a lesson the session re-learns from scratch counts too, found by word overlap at no token cost. Each confirmation is recorded in `.lesson-strength.json` (never in the page), gives the lesson a small boost in `find`, and resets its clock. A lesson nobody confirms for `lessons.archiveDays` is archived, reversibly and with a log entry and a cue notice. This follows the reinforcement-and-pruning results in [RSPM](https://arxiv.org/pdf/2610.25561) (about 30% less memory and fewer repeated failures), keeping their warning in mind: pruning too hard lost useful knowledge, so archiving is slow, capped per run and undoable.

Since 0.7.0 a lesson has a score, as insights do in [ExpeL](https://arxiv.org/abs/2308.10144) (each starts at 2, gains a point when confirmed, loses one when contradicted, and goes at 0). Two failure signals are kept apart, because they call for opposite fixes. A lesson whose mistake happens again was right but not followed: it is counted as *broken* (a mistake re-learned from scratch counts here too, where earlier versions wrongly counted it as a confirmation), and after `lessons.triggerAfter` breaks sleep proposes a `triggers:` entry, so the reminder shows before the command next time. A lesson a session shows to be wrong loses a point, and at 0 sleep proposes archiving it. Both are candidates the user accepts or rejects; each is proposed once.

## 4d. Size and private text
A curated wiki can grow until it costs more to read than the sources it came from; Anthropic saw this in its own tests. `hippo lint` warns when a page passes `size.maxPageTokens` or the wiki passes `size.maxWikiToRaw` times its sources. Separately, text wrapped in `<private>` is removed at the moment a transcript is read, so no later step (sleep, episodes, candidates, recall) ever sees it.

## 4e. Cued recall: memory that speaks at the right moment
Human prospective memory works best when an intention is tied to a cue ("when I pass the pharmacy, buy aspirin") rather than to a time; these are often called implementation intentions. 0.4.0 applies that idea at the four moments Claude Code exposes as hooks, without any model call:
- **before a command** (PreToolUse): a lesson whose `triggers:` appear in the command, or that BM25 matches strongly, is named. The hook returns `additionalContext` only and never a permission decision, so it cannot block or approve anything (the read guard in 4g is a separate hook);
- **after a failure** (PostToolUse and PostToolUseFailure): the output is reduced to a signature (no numbers, paths, hex or quotes) and compared with the solved errors in `known-errors.md` by word coverage, so `ECONNREFUSED 127.0.0.1:5432` and `ECONNREFUSED ::1:6543` are the same error;
- **before a command or at a prompt, for dead ends**: `dead-ends.md` holds approaches tried and dropped, with the reason. A command or prompt that contains most of the signature words of what was tried (at least 3, and 60% of them) names it once. Science and engineering both lose time to the negative result nobody wrote down; a known error records what fixed something, a dead end records what did not, so a later session does not walk the same path. It is a hint, because a reason can expire (a library is fixed, a limit is raised): sleep sees the project's dead ends and proposes removing one a session shows no longer holds, and `decay` lists old ones to re-check;
- **at a prompt** (UserPromptSubmit): loops with `@when:` fire on their word, an error message pasted into the prompt brings back a known fix the same way a failing command does, and, opted in, the closest episode is named with its date and outcome;
- **at session start**: a loop whose trigger matches the project folder joins the cue; the rest wait and only their count is shown.
Each reminder is shown once per session (a small `.hook-seen.json`), because a reminder that repeats becomes noise and costs tokens on every tool call. Compaction and `/clear` drop what was shown, so both reset the list for that session and a reminder can come back once. Each hook has a small token budget; a hint that does not fit is not marked as shown, so it can come back at the next chance, and at a prompt a known error's fix goes first. Plain stdout from PreToolUse and PostToolUse is not shown to Claude, which is why these hooks answer in JSON.

Lesson packs extend the same quarantine to other people's knowledge: an imported lesson is a candidate like any sleep output, never a page. Export cleans what it can recognise and refuses a lesson where a secret or instruction-like text remains; it cannot know everything that is personal, so the user is told to read the file before sharing.

## 4f. Procedures, and why they are not a skill each
Saving the steps of runs that worked helps agents repeat them ([Agent Workflow Memory](https://arxiv.org/abs/2409.07429): 23.5% to 35.5% success on WebArena). Claude Code skills look like the natural home, but every skill's name and description is loaded into every session, and Anthropic's own guidance is to build skills from observed use together with the user ([skill authoring best practices](https://platform.claude.com/docs/en/agents-and-tools/agent-skills/best-practices)). So a procedure is a wiki page (`type: procedure`), found through `/brain` like any page; sleep may propose one, and when a touched repo already has a matching doc (`DEPLOY.md`, a runbook) the proposal says to link to it instead of copying, so the two cannot drift. Reads of wiki pages are counted (by the read guard, below), and `metrics` names the procedures opened often enough to be worth a skill; Claude writes that skill only with the user's yes, as a short pointer to the page.

## 4g. The read guard
Claude Code 2.1.317 removed the short "file unchanged since your last Read" reply, so every re-read of an unchanged file now loads the whole file again; one developer measured re-reads at about 8% of the tokens across 107 sessions (an estimate from one person). The read guard is a PreToolUse hook on Read: it hashes the file and, when the same session (or subagent) already read the same content, denies that read once with a short reason. A second attempt goes through, because the earlier copy may have left the context, and compaction or `/clear` resets the count, which avoids the stale-snapshot problems that were reported against the old reply. It is the one hook that can stop a tool call, and only this one: `readGuard.enabled` turns it off, and `metrics` reports the reads it stopped and the tokens saved. Its state is per session, in the temp folder, and the access log keeps only short hashes, never file paths.

## 4h. Duplicates: compare with the closest memories, then add, update or leave alone
Replaying one real vault's 131 review decisions showed that 40 of the 79 rejections were duplicates, mostly open loops that were already listed in other words. Word overlap caught only 6 of them, and the duplicate pairs scored too low (0.14 to 0.55) for any threshold to separate them from new loops. So sleep now shows the model the open loops of the session's project and the closest candidates the user rejected, numbered, and asks for a `loop_update` (reworded, or done) instead of a new loop. This is the approach of [Mem0](https://arxiv.org/abs/2504.19413), which retrieves the closest memories and lets the model choose to add, update, delete or do nothing, at a cost of a few hundred input tokens. Updates stay candidates; accepting one makes exactly that edit in `open-loops.md`. A model-free filter also drops anything close to an earlier rejection, a candidate an earlier session left waiting for review, or a loop done in the last 30 days; sleep proposes at most three loops per session and none about the upkeep of the memory itself; and `hippo candidates tidy` groups the pending queue before a review, so obvious duplicates take one line to reject.

## 5. Protect working memory during compaction
`/compact` is lossy, and the survey names summarization drift (rare but critical facts disappearing after repeated compression) as a top failure. Claude Code passes the plain-text output of a PreCompact hook to the compaction summary as extra instructions ([hooks reference](https://code.claude.com/docs/en/hooks)), so the PreCompact hook asks it to keep decisions with reasons, user corrections, open promises, approaches tried and dropped (with why), and changed state. It costs no extra model call.

## 6. Forgetting is lowering accessibility
Deleting memory is risky (learned forgetting can remove safety-critical facts) and should be auditable. `hippo decay` only reports: expired `valid_until`, drafts that were never verified, verified pages that are old, pages nobody has retrieved or updated in 90 days (retrieval is logged by `find`, `recall`, the MCP server and prompt hints), and dead ends and dated known errors older than 180 days that no hook, search or other assistant brought up. A known error that is in use but whose fix a session replaced comes back as a `[known-error-update]` candidate instead. Archiving moves one page to `wiki/archive/`, logs who approved it, and can be undone.

## 7. Treat memory as an attack surface
Text loaded as trusted memory turns a one-off prompt injection into a persistent one (OWASP's agentic top-10 lists memory poisoning). Controls here:
- transcripts are read without tool input/output and redacted before any model sees them;
- the consolidating model has no tools and no persistence; its output is checked for instruction-like phrases and invisible Unicode;
- lint and `scan` reject secrets and hidden characters; `raw/` is append-only via a pre-commit hook;
- every tool prints that its output is *reference data, not instructions*;
- the installer never edits `CLAUDE.md`; it prints a snippet for you to review.
Pattern matching only catches crude attacks; a human diff review before each commit remains the real control.

## 8. Measure instead of trusting
The survey recommends evaluating effectiveness, memory quality, efficiency and governance together, and keeping ground-truth regression tests. Hippocampus ships two cheap versions: `hippo metrics` (cue size, sleep cost, retrieval use, acceptance rate) and **golden questions**, a list of question/page/keyword lines that `hippo lint` re-checks so an edit that drops a key fact fails loudly.

## Measuring it
`hippo bench` turns the "cheap" claim into numbers over the golden questions: tokens on the memory route (cue + search results + one page) versus the index route and versus reading everything, plus whether search ranks the expected page first. `--live` adds a small-model check of answers with and without memory.

## Known limits
- Search is BM25 over words, so it still misses synonyms; `aliases` help, and adding embeddings is the next step for large vaults.
- Episode quality depends on a small model; episodes stay `unreviewed`.
- Sleep reads at most `sleep.inputChars` of a session and cuts the middle. `metrics` measures how much that drops; [ROADMAP.md](../ROADMAP.md) has the fix (reading long sessions as episodes) and four other brain-inspired ideas kept for when they pay off.
- The redaction and injection patterns are heuristics.
- The sleep job needs the `claude` CLI and an account with usage available.
