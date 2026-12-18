# Open loops in detail

Read this when the user asks about to-dos or reminders (`/brain loops`, "what's next", "remind me", "I'm waiting on X"), or a session note, commit note or merge note names a loop. Every change goes through a `hippo loop` command; never delete a line of `open-loops.md`.

- To see them, run `hippo loop list` (open loops only, due ones first; add words or `--project P` to narrow it, `--waiting` for those waiting on someone else), not the whole `open-loops.md`.
- To add one, run `hippo loop add "<text>" [--project P] [--due YYYY-MM-DD] [--when X] [--every week] [--after YYYY-MM-DD] [--waiting-on who]` (it refuses a near-copy of an open loop and shows it: tell the user, and add `--force` only if they say it is a different to-do).
- To close, drop, snooze or date one loop, run `hippo loop close|drop|snooze|due <a few of its words> [--day YYYY-MM-DD | --days N]` (it refuses when several loops match: add a word), and edit the file by hand in its format only for other changes; never delete a line.
- "Remind me when I touch X" = add `@when:X` (a word, `"a phrase"` or a path) so it shows only then; "by Friday" or a deadline = add `@due:YYYY-MM-DD`; "every week" or another repeat = add `@every:week` (`day`, `month`, `2w`...), and closing it adds the next copy.
- "Not now" or "after the holidays" = add `@after:YYYY-MM-DD`, which keeps it out of the session-start note until then.
- A loop shown as "due ..., the day its text names" has no `@due:` of its own; if the user says the real deadline is another day, set it with `hippo loop due`.
- When a commit note says a loop may be done, ask once before closing it, and on a yes run the command the note shows; when it names loops waiting on that one, say they can move once it is closed.
- When the session-start note names a commit left unfinished by its message, ask once whether that work is still open; on a yes, add a loop that says what is left to do, in the user's words.
- When it names a reverted commit, ask once whether that approach did not hold; on a yes, run the `hippo deadends add` command it shows, with the reason the user gives.
- When it names a stash left for a week or more, ask once whether to bring it back (the user runs `git stash pop` or `apply`) or keep it as a to-do; never apply or drop a stash yourself.
- When a merge note names reminders that came up only on the merged branch, ask once whether they are done.
- "What should I do next?" or "what's next" = run `hippo loop next` (one loop and why: due first, then one whose trigger matches here, then one just freed, then this project's, then the one free the longest) and offer its close or snooze words.
- "I have ten minutes" or "something quick" = `hippo loop next --quick`, which picks among loops marked small; "that one is quick" = `hippo loop small <words>`; "not that one" or "something else" = `hippo loop next --skip <words from the one shown>` (add `--skip` again for each one passed over).
- When `hippo decay` lists a loop freed by a dropped loop and left untouched, ask once whether to start it or drop it too.
- A loop marked "back from snooze" is one the user put off until now: mention it.
- To stop a repeat, drop it (`hippo loop drop`).
- A loop closed or dropped by mistake comes back with `hippo loop reopen <words>`, also once it was moved to `open-loops-archive.md`.
- "Do this after X" = `hippo loop add "<text>" --needs "<words from X>"`, which keeps it out of the session-start note until X is closed; "remind me when I'm on branch B" = `@when:branch:B`.
- "I'm waiting on Dana for this" = `hippo loop wait <words> --on dana` (`--off` when the reply comes): the session-start note then only counts it, until it is due.
- When the cue says a loop has waited on someone for days ("Waiting on dana for 9 days"), ask once whether to follow up and offer a short draft for the user to send; when the reply comes, run the `hippo loop wait ... --off` or `hippo loop close` the line gives.
- When `hippo decay` lists closed loops that could move, offer `hippo loop archive` (it shows the list; `--apply` moves them, on the user's yes).
- When the cue brings back an old loop ("still open after N days"), ask once whether to close it, keep it, snooze it with `@after:`, or give it a `@due:` or `@when:`, and use the `hippo loop` words the line gives
- When the session-start note says a loop was picked last time and is still open, mention it once and offer to start it now, snooze it, or close it if it is done.
