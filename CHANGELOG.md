# Changelog

## 0.4.0
Memory that speaks up at the right moment. All of it is local code: no model calls, each item at most once per session, and no hook ever blocks a tool.
- **Reminder before repeating a mistake.** New PreToolUse hook: before a shell command, a lesson whose `triggers:` appear in it, or that matches it strongly, is named with its tldr (`guard` settings).
- **Known errors.** `known-errors.md` holds `- error: ... | fix: ...` lines (`hippo errors add|list|match|check`). New PostToolUse and PostToolUseFailure hooks match a failing command's output (ignoring numbers, paths and quotes) and bring back the fix. Sleep proposes `[known-error]` candidates; accepting one adds its line.
- **Reminders with a trigger.** An open loop with `@when:<word>`, `@when:"a phrase"` or `@when:<path>` stays out of the cue until the project folder, a prompt, a command or an edited file mentions it.
- **Similar past sessions.** With prompt hints on, a prompt that matches an episode adds one line with its date, title and outcome (`promptHint.episodes`).
- **Lesson packs.** `hippo pack export` writes lessons to JSON without private text, secrets, emails or home paths, skipping `share: false` and anything still suspicious. `hippo pack import` quarantines another pack's lessons as `[lesson/imported]` candidates, skipping duplicates and flagging instruction-like text.
- **Map.** `hippo map` writes an offline HTML map of pages and links with orphans, hubs, broken links and overloaded pages.
- Re-run `hippo install` after updating a manual install to get the new hooks (`hippo doctor` says so); the plugin gets them on update.

## 0.3.0
- **Lesson reinforcement.** Sleep records which existing lessons a session applied or re-learned. Confirmed lessons rank higher in `find`; lessons no session confirms for 120 days are archived (logged, shown in the next cue, undo with `hippo decay --restore`). Turn off with `lessons.autoArchive: false`.
- **Private text.** Anything between `<private>` and `</private>` is removed when a transcript is read, so it never reaches sleep, episodes, candidates or recall.
- **`hippo bench`.** Token meter over the golden questions: memory route versus index route versus no memory, plus a search check. Free by default; `--live` asks the small model within sleep's budget.
- **Size alarm.** `hippo lint` warns about pages over ~3,000 tokens and a wiki bigger than its sources.
- Headless runs started by sleep or bench never load the memory cue.

## 0.2.0
- **Claude Code plugin.** Install with `/plugin install hippocampus --marketplace Jcmouy/hippocampus`. Hooks and the `brain` skill come with the plugin; the vault folder is a plugin option. The manual `hippo install` still works.
- **Sleep reviews what you already know.** The closest wiki pages are checked against each session, and contradictions become `[correction]` candidates for you to verify. Pages are never edited automatically.
- **BM25 search** in `hippo find` (field-weighted, accent- and plural-tolerant, English and Spanish stopwords). No dependencies.
- **`hippo lint --fix-links`** repairs broken links that have one clearly closest page name.

## 0.1.0
- First public release.
