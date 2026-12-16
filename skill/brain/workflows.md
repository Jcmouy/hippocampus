# Workflows in detail

## Ingest (one source at a time; the user stays involved)
1. Classify the source (article, paper, transcript, docs, report, code, personal note) and extract with a depth that fits its type.
2. Save the original into `raw/` with a kebab-case name if it isn't there (images into `raw/assets/` with a one-line description). Never edit an existing raw file.
3. Tell the user 3-5 key takeaways and ask what to emphasise.
4. Write `wiki/sources/<name>.md`. Update or create the entity, concept and other pages it touches (usually 5-15), noting where it contradicts or strengthens existing claims.
5. Update `wiki/index.md` and append to `wiki/log.md` (`## [YYYY-MM-DD] ingest | Title`).
6. Run `lint`, fix errors, show `git diff --stat` and the main changes, and wait for approval before committing (`ingest: <title>`).

## Query
1. `find <terms>` and the index; choose pages by `tldr`; read only those.
2. Answer with `[[page]]` citations, quoting raw sources when needed; separate `Inference:`.
3. Offer to file a reusable answer under `wiki/syntheses/` (then index + log as `query | ...`).
4. If the vault cannot answer, say so and suggest what to ingest. Do not invent.

## Review candidates
Keep it to one exchange, so a review takes about two minutes. Start with `candidates tidy`: it puts first what is already covered (an open loop, a page, something the user rejected before) and groups candidates that say nearly the same thing, so those become one line ("1-6: duplicates, reject"). Then `candidates show <id>` as needed. Propose a verdict for every candidate in one numbered list, one line each: accept (as which page, lesson or loop), reject (duplicate, trivial, wrong) or edit, with a reason. Group obvious rejects ("4-9: duplicates of pages you already have"). The user answers once; take their answer item by item and ask only about what it leaves unclear. A candidate marked `possible duplicate of [[x]]` usually means: update page x instead. A `[known-error]` candidate is one line: accepting it with `candidates accept <id>` adds it to `known-errors.md` (check the error text is the stable message and the fix is right). A `[dead-end]` candidate is one line too: accepting it adds it to `dead-ends.md` (check it was really tried and dropped, not just weighed, and that the reason is stated). A `[dead-end-remove]` candidate means a session showed a listed dead end no longer holds: accepting removes that line. A `[loop-update]` candidate rewrites or closes one open loop: accepting it makes that one edit in `open-loops.md`. A `[lesson-trigger]` candidate means a lesson's mistake happened again in several sessions: accepting it adds `triggers: [<command>]` to the lesson, so the reminder shows before that command (check the command is the stable part, such as `git push --force`; give another with `--trigger "<command>"`). A `[lesson-archive]` candidate means sessions showed a lesson wrong more often than they confirmed it: accepting archives it (undo: `decay --restore`); if only part is wrong, edit the page instead and reject the candidate. A page proposal of type `procedure` with a `repo-doc:` line: that repo already documents the steps, so the page links to that file instead of copying them. A `[lesson/imported]` candidate came from someone else's lesson pack: accept only what fits this user's work, and write the page in your own words. A `[correction]` candidate says a session contradicted page x: check the current state (code, docs, site) first; if the session is right, update the page (bump `updated:`), if both can be true add a `## Contradictions` note and set `status: disputed`, and if the page is right, reject the candidate. If the cue named auto-accepted lessons, list them in the same review: when the user keeps one, link it from a related page (lint flags it until then) and set `status: verified` only if they confirm it; when they drop one, `candidates undo <id>`. After the user decides, draft the page or loop with them, record it (`candidates accept <id> --page <name>`, one per page; rejects and accepts with no page can go together: `candidates reject <id> <id>... --note ...`), lint, show the diff.

## Lint
1. `lint` and fix structural errors. A broken link with a "did you mean" hint can be repaired with `lint --fix-links` (show the diff). A size warning means a page should be split or condensed, or the wiki has outgrown its sources: propose merging repeated pages before adding more.
2. `conflicts` lists pages that give different values for the same fact (a version, port, price, date). Check each against its sources; a real one goes under `## Contradictions` on both pages with `status: disputed`.
3. Semantic pass, as a read-only report first: contradictions (beyond what `conflicts` can see), claims superseded by newer sources, expired `valid_until`, concepts mentioned on 3+ pages without their own page, weak provenance, drafts older than 30 days, gaps worth a web search, next questions.
4. Present findings ranked by importance; apply fixes only after approval; log as `lint | ...`.

## Forgetting
`decay` reports pages to re-verify or archive, including lessons no session has confirmed. Archiving is one page at a time, after approval: `decay --apply <page>` (undo: `--restore <page>`). Nothing is deleted. With `lessons.autoArchive` on (the default), sleep archives unconfirmed lessons by itself and the next cue says which; restore any the user still wants.

## Capture during work
When the user corrects you or a hard-won lesson appears, offer to add it to `inbox.md` or `wiki/lessons/` as `status: draft`. When the user drops an approach because it did not work, offer one line with `deadends add "<what was tried>" --why "<why>"`; when a listed dead end turns out to work now, offer to delete its line. Promoting it into any instruction file needs the user's approval.
