# Changelog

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
