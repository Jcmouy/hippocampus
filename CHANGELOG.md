# Changelog

## Unreleased
Hippocampus for apps that bring their own AI.
- **A stable way in.** `require("hippocampus-memory/api")` opens a vault with the app's own transcripts folder and gives the start note, the open loops, the review queue (accept, reject) and sleep. It keeps its names within a major version; `src/` stays free to change. See [docs/api.md](docs/api.md).
- **Sleep with any model.** `HIPPO_MODEL_CMD` names a command that reads the prompt and answers in JSON, so ChatGPT, Gemini or a local model can consolidate sessions; `scripts/model-openai-compatible.js` is one for any OpenAI-compatible endpoint (OpenAI, Gemini, Ollama). Without it, sleep runs `claude -p` as before; `hippo doctor` checks whichever is set.
- **Lists as data.** `hippo loop list --json` and `hippo candidates list --json`, so an app doesn't read text meant for people.
- **The notes, for any assistant.** The notes Claude Code's hooks add on a prompt, before a command, an edit or a plan, and after a command now live in `src/notices.js`; the hooks and the API (`promptHint`, `beforeTool`, `afterTool`) call the same code, so an app gets the same text.
- **A lesson accepted elsewhere.** `hippo candidates accept <id> --as-draft` writes the lesson's draft page, listed in the index and the log, as auto-accept does, for an app whose review can't draft the page with the user.

## 0.10.62
Days off on the right day, and fewer pages for folders that are not work.
- **Uruguay's Monday holidays.** April 19 and May 18 were missing, and October 12 counted on its date; the law (Ley 16.805) keeps all three on the Monday before when they fall on a Tuesday or Wednesday, and the Monday after on a Thursday or Friday. They now count that way.
- **Folders that are not work.** A session in OneDrive, Dropbox, Google Drive, a "New folder" or "Nueva carpeta", or a test or temp folder no longer counts toward a work-map page.
- **A deadline on a day off.** A to-do due on a weekend, a holiday or a learned day off says so in the start note, with the last working day before it.
- **days-off.md is checked.** `hippo lint` names a line it cannot count (a day that does not exist, or no date), instead of ignoring it.
- **Safer daily copies.** A file under 1 MB is compared byte for byte before it is shared with the copy before, so an edit made within the same second that kept the size is never lost; the shared-file part is now tested on Windows too.

## 0.10.61
Days off learned from the sessions, in any country.
- **It learns your days off.** The built-in holidays cover 8 countries, and never a regional holiday or a court recess. Now, when a session says a day is off ("the office closes Monday for the city's holiday"), sleep proposes a `[day-off]` for your review; accepting it adds the day to `days-off.md` in the vault, one that comes back every year as `MM-DD`, and deadlines counted in working days skip it. A day that already counts as off is not proposed, and a vacation or a sick day never is. The file is plain text: add or remove lines freely.

## 0.10.60
The self-adapting parts made sturdier, and joined to the rest.
- **A work-map page never takes a name another page has.** A folder or client named like an existing page (a concept, a source) made a second page with the same name, so every lint showed an error. It is now called `<name>-work`.
- **Quiet work is not offered for discarding.** A work-map page with no session for a month got the weekly "draft for N days: verify or discard" offer, and archiving it meant it never came back. These pages are kept up to date by the sessions, so the offer is gone; instead, the weekly check names quiet work that still has open to-dos ("no session since November 3, and 2 open to-dos name it").
- **Pages for the same work link to each other.** A folder and the client it is for each get a page; they now list each other under Related, and a decision repeated in later sessions is listed once.
- **The daily copy survives a bad file.** One broken link (or a file removed while copying) stopped the whole copy, every day, with the error only in a log. It is now left out and counted. A failed or stopped copy is said by `hippo doctor`, the weekly check and the start note, with any file left out for being over 50 MB.
- **Smaller copies.** A file that did not change is a hard link to the copy before, so seven daily copies take about the room of one.
- **Holidays that move each year.** Carnival, Semana de Turismo and Holy Week, Good Friday, Easter Monday and the weekday holidays (Thanksgiving, the US and UK Mondays) now count as days off, so a deadline counted in working days lands right.
- **A calendar imported again loses closed to-dos.** A to-do closed in the last 60 days stays in `calendar.ics` marked cancelled, with the same event, so importing the file again takes it off.

## 0.10.59
It adapts by itself, with nothing to set up.
- **A work map.** What keeps coming back across sessions (the folder a session ran in, and what sleep names as what the work was for: a client, a project, a case, a course) gets a page of its own once it came up in 3 sessions on 2 different days: a draft under `wiki/entities/` with its sessions, decisions and open to-dos, kept up to date, listed in the index and on the `work-map` page. The start note names it in its folder. What you write on it is kept; an archived page is not made again. `hippo workmap` lists the tally.
- **Learning that fits the work.** Sleep tells the model whether the session was code, writing, research or planning, from what it did, so it looks first for what fits that work, and gives it the days off near the session date (weekends and the fixed-date holidays of the country the time zone is in, plus `holidays.extra`).
- **Features that turn on by themselves.** Once a to-do has a due day, `calendar.ics` in the vault holds the dated to-dos for any calendar app, and the start note says so once (`hippo calendar`).
- **Lines that fade.** A start-note line whose subject does not change shows on 3 days, then rests, longer each time; it is back as soon as its subject changes. Deadlines, failures and one-time lines never fade.
- **A daily copy, once there is enough to lose.** After 5 sessions learned from (or one accepted review), the session-start catch-up copies the vault once a day, keeping 7 copies, outside the vault; the start note offers once to keep them on another drive (`hippo backup`, `--now`). A vault with a git remote is left to git.
- **Search that learns your words.** A search that found nothing teaches the page Claude opens next, and a list of everyday work words in English and Spanish (plazo and deadline, demanda and lawsuit) finds a page in the other language.

## 0.10.58
A guided installer for macOS.
- **Install on a Mac in one line.** `curl -fsSL https://raw.githubusercontent.com/Jcmouy/hippocampus/main/scripts/install-mac.sh | bash` asks the same questions as the Windows installer (notes language, the name Claude calls you, a line on your work, the folder, the answer language, a desktop icon, Obsidian), shows the plan and starts only on your yes. It installs what is missing with no administrator password: Apple's command line tools for Git, Node.js (Homebrew, or the official build checked against its checksum into your home folder), Claude Code with its official installer, the plugin and Obsidian, and creates the vault. A folder that syncs to the cloud is refused for the vault.
- **A Claude icon on the desktop.** A double-click opens Claude in Terminal in your work folder, and a client's folder dropped on the icon opens Claude in that folder, the Mac counterpart of Open Claude here on Windows.

## 0.10.57
Moved deadlines and changed preferences.
- **A moved deadline takes its new day.** When a session moved a to-do's date (an extension to January 20 of a deadline due January 8), the update changed the to-do's words but kept the old `@due:` day, so the start note counted down to the wrong day. Sleep now gives the update the new day as `@due:` (checked like any other: a day that does not exist, or years away, is dropped and the old one stays), and accepting the update replaces the old day.
- **A changed preference goes up for review.** A preference a session showed wrong more often than confirmed left the start note, but nothing was proposed, so it was simply gone. It now goes up for review at once as a correction of its page, with what the page says and what the session showed, so you confirm the new way (once per preference until reviewed).

## 0.10.56
Deadlines remind, and preferences keep up.
- **Deadlines from a session remind.** A to-do a session found ("the deadline is Friday January 8") waited for review without a word in the start note, and once kept it never showed as due, since only a written-out day (2027-01-08) counts. Sleep now works out the day from the session date and adds `@due:` (a day that does not exist, or years away, is dropped), and the start note lists such a to-do while it waits for review if it is due within 14 days, so Claude asks once whether to keep it.
- **A preference accepted the usual way shows.** 0.10.55 only knew a preference when the decision named its page or the page was tagged, and the review did neither. A lesson page that says the same as an accepted preference now counts, and the review steps name the page and tag it.
- **A changed preference gives way.** Sleep never saw the preferences unless the session's words matched them, so it could not confirm one or notice it changed. It now always sees them; one shown wrong more often than confirmed leaves the start note until the review sleep proposes.
- **Small fixes.** A procedure proposal turned down only as a duplicate of another one no longer blocks the request, and a session that failed after waiting for the daily cap is no longer counted as waiting.

## 0.10.55
What you tell it sticks.
- **A no to a short repeated request sticks.** When a request comes back ("redactar una demanda"), sleep proposes writing it down as a procedure. A request of two key words slipped past the check for a proposal already waiting or already turned down, so the same proposal came back every session (11 copies in one simulated day) and again after you rejected it. Requests are now matched the way repeated requests are, so it is proposed once, and once turned down it is not proposed again, by sleep or by the weekly check.
- **Your preferences in every session.** A lesson accepted as a preference was only shown when your words matched it, which in a test was 1 request in 4, and a preference that never came up was archived after 120 days. Accepted preferences are now listed in every start note (3 at most), showing one counts as use, and a preference waiting for review no longer expires.
- **Learning fits work that is not code.** The learning step described every session as coding and tagged only technologies, so writing, legal or research sessions got thin notes and no tags. It now covers any work and tags its field and kind of document, never names of people or clients.
- **Sessions held back by the daily cap are named.** Past `sleep.maxRunsPerDay` (12) a day, sessions waited without a word and were dropped after 14 days. The start note and `hippo metrics` now say how many wait, catch-ups take them first (6 at a time when more than 3 wait), and the start note warns before the oldest is too old to read.
- **Open Claude here (Windows installer).** The installer can add Open Claude here to the right-click menu of folders, so each client's folder is its own project in the memory instead of every session sharing the desktop icon's folder.

## 0.10.54
A guided installer for Windows, and Claude calls you by your name.
- **Guided installer for Windows.** One line in PowerShell (`irm https://raw.githubusercontent.com/Jcmouy/hippocampus/main/scripts/install-windows.ps1 | iex`) asks the notes language, the name Claude should call you, one line on your work, the vault folder, whether Claude always answers in that language, whether to add a desktop icon and whether to install Obsidian. It shows the plan, and only on your yes installs what is missing: Node.js and Git (winget), Claude Code (its official installer), the plugin with the folder as its Vault folder option, Obsidian, and the vault. A folder inside OneDrive is refused. The desktop icon opens Claude Code in a folder you pick, with no typing; Obsidian opens the vault on first launch; the answer language is Claude Code's own `language` setting. Learning from sessions stays on, and the last message says how to turn it off. Settings files already there only get what they lack, after a backup copy. It never signs in for you, says what is left at the end, and can be run again to update. Messages are in Spanish when the notes are, in English otherwise.
- **The name Claude calls you.** `hippo init --name "Ana"` saves `"user": { "name": "Ana" }` in the vault's `.hippocampus.json`, and every session-start note opens with it, in every project. Only a name is accepted (up to five words of letters, 40 characters at most, nothing that reads like an instruction); `hippo doctor` shows the name, or why one in the settings is not used. `--about "labor law firm"` adds one line on your work, shown after the name, and `--no-learning` turns learning off. An existing settings file is left alone, as with `--language`, and init shows the line to add.

## 0.10.53
A vault in Spanish from the first page.
- **Spanish starter vault.** `hippo init --language Spanish` (also `español`, `castellano` or `es`, saved as `Spanish`) now writes the sample pages, the index, the history, the example to-do and the vault's readme in Spanish, in place of the English ones. Notes from sessions were already written in the chosen language; now the vault opens in Obsidian in Spanish too. Folder names (`wiki/concepts` and the rest) and the vault's rules for Claude (`CLAUDE.md`) stay in English, since code and Claude read them.
- **Claude is told the notes' language.** A vault started with `--language` gets a "Notes language" section in its `CLAUDE.md`: every page, heading, index line, log entry and to-do is written in that language, with the Spanish names of the sections the rules give in English (`## Contraargumentos y vacíos`, `## Contradicciones`).
- **The checks read Spanish section names.** Lint takes a concept page's counter-arguments section in Spanish or Portuguese (`## Contraargumentos y vacíos`, `## Contra-argumentos e lacunas`) and no longer warns about it every week. `hippo conflicts` reads a `## Contradicciones` section, so a contradiction recorded there is not reported again.

## 0.10.52
One request with a lot of work is learned from.
- **Sessions with one request are consolidated.** Sleep only learned from sessions with 3 or more of your messages, so a session where you gave one request ("build the export with tests") and Claude worked on its own for an hour, editing files, was skipped: no episode, no lessons, no to-dos. A session now counts when it has 3 of your messages, or fewer with work by Claude: it edited a file, or answered 8 times or more (`sleep.minWorkTurns`). A quick question still only has its ask noted. Sessions of the last 14 days that an older version set aside as too short are looked at once more.
- **The start note reads a bounded amount.** To find the last session in a folder it reads at most 8 MB of transcripts in all, so a few quick questions with huge tool output never slow the session start.

## 0.10.51
The start note says the right thing, and failures are no longer silent.
- **A quick question no longer hides your last session.** 0.10.50 named the newest session in a folder while sleep had not learned from it, so a one-line question asked there took the place of the real work, marked as "not learned from yet" though a session that short never is. Sessions too short for sleep are now passed over, and the newest real one (or the last episode) is named.
- **Signed out is told as signed out.** When the claude command that sleep runs is not signed in, the start note now says to run claude and sign in with /login, instead of saying it waits for the plan's usage limit. A busy service waits 15 minutes.
- **The real reset time.** Limit messages that give the time in words ("resets 3pm", "resets 3:30pm", "resets Mon 9am") are now read in your time zone, so the start note gives the real time and sleep does not try again every hour in between.
- **bench --key leaves a record.** Pointing a golden question at another page now moves the page's `updated:` to today and adds a line to `log.md`, like the other commands that edit a page.
- **A hook that fails is noticed.** A hook never breaks a session, so a failure used to leave no trace. Each one now leaves a line in `.hook-errors.jsonl` (local, git-ignored, never the hook's input): the next session start says once which hook failed and how often, and `hippo doctor` lists the failures of the last 7 days.
- **Retry from the weekly check.** Sessions sleep gave up on are also offered for a retry in the weekly check's Start here, so they are not lost when the one line in the start note was missed. The offer goes away once they are retried.

## 0.10.50
Sleep waits out a plan limit, and says what it could not do.
- **A plan limit no longer loses sessions.** When your plan's usage limit was reached, each call sleep made failed, two failures made it give up on that session for good, and every failure counted toward the day's cap. Now sleep sees the limit, makes no more calls until it resets (the time claude gives, or an hour), counts nothing, and the first session start after the reset learns from the sessions that waited. The start note says so in one line while it waits. Sessions given up on for this reason under 0.10.49 or earlier are tried again.
- **Sessions sleep gave up on are told.** A session that failed twice for another reason is named once in the start note, with the error, and `hippo metrics` counts them. `hippo sleep --catchup --retry` tries them again.
- **Learned search words keep their spelling.** A word learned from your messages is kept as you wrote it ("files", not "fil"), so one offered for a page's aliases reads as a word, and the forms kept by 0.10.49 or earlier ("file", "fil") count together with it. A dead end shown under an older version still counts as in use.
- **Told after an update.** The first session after Hippocampus updates says once which version came in, with the headline of each new version, and runs `hippo doctor` in the background; the next session start names what it found to fix, once, and says nothing when all is well.
- **Where you left off, even before sleep learns.** "Last session here" used to wait for sleep's episode, so after a short session, a limit or a failure it named an older one. It now names the newer session by its title or first message, marked as not learned from yet.
- **A search test whose answer moved gets a one-step fix.** When the page that came first holds the expected answer and the expected page does not (the answer moved, or a split put it elsewhere), the search test says the answer key is likely out of date and gives the command that fixes it on your yes: `hippo bench --key "<question start>" <page>`.

## 0.10.49
The same in Spanish and English.
- **Errors in Spanish count as errors.** A Windows set to Spanish says `no se reconoce`, `No se encuentra el archivo`, `Acceso denegado` or `no se pudo`. Those lines now count as errors the way their English versions do, so known errors and the warning before a repeated mistake work there too.
- **A commit closes a to-do in the other language.** `send invoice to Dana` now closes the to-do `Mandar la factura a Dana`, and the other way round, through the same word groups search already uses (send/mandar/enviar, certificate/certificado, and about twenty more common verbs and nouns).
- **The same note in either language is one note.** A lesson written in Spanish and the same lesson in English now count as a duplicate, so it is reinforced instead of saved twice.
- **Plurals match in both languages.** `clientes` finds `cliente`, `mensajes` finds `mensaje`, `files` finds `file`, in search and everywhere words are compared.
- **An unfinished commit is noticed in Spanish.** `a medias`, `sin terminar`, `en progreso` and `incompleto` now count like `wip`.

## 0.10.48
From real use.
- **doctor no longer mistakes your own hooks for Hippocampus.** It looked only at the file name, so a hook of your own called `session-start.js` made it warn of a duplicate manual install (and suggest `hippo uninstall`, which would have done nothing), and without the plugin it counted that hook as Hippocampus installed. It now uses the same test as `uninstall`: the hook's path points into Hippocampus.

## 0.10.47
Procedures that grow into skills.
- **It notes what you asked for.** Sleep writes one line per session with the task you asked for, from the call it already makes (no extra cost). A session too short for sleep gets its first message instead, without the model. They are kept in `.asks.jsonl`, git-ignored.
- **The second time, a procedure.** When a task comes back in another session and no procedure page covers it, sleep proposes one, with the dates and episodes of the sessions that did it. Nothing is written until you accept it.
- **The third time, a skill.** When a procedure is used 3 times in 30 days (sessions that asked for it plus opens of its page; `procedures.skillAfter`, now 3), the weekly check's Start here offers once to make it a skill. On your yes, Claude writes a short skill that only points at the page and adds `skill: <path>` to the page. A task asked in 3 sessions with no page at all is offered as a procedure the same way.
- **It keeps up.** When a session does a procedure's step another way that works, sleep proposes the change (`[procedure-update]`, reviewed like a correction). A skill unused for 90 days (`procedures.unusedDays`) is offered for removal; the page stays.
- **Short sessions no longer block the catch-up.** A session too short to consolidate is now marked as seen, so it stops taking one of the 3 places each session start gives to sessions that were not consolidated (for example after a window was closed).

## 0.10.46
From the first days of real use.
- **Old commands in a CLAUDE.md are caught.** A vault set up before the plugin had its own scripts (`node tools/wiki-find.js`, `tools/recall.js` and the rest). A CLAUDE.md that still names them sends every session to a file that is gone. `hippo doctor` now lists each such line in your global CLAUDE.md, your vault's and the project's, with the `hippo` command that replaces it (`wiki-find.js` -> `hippo find`), and the session cue says so in one line until the line changes. Hippocampus never edits a CLAUDE.md itself: changing the line is yours.
- **The batch's commit takes the .gitignore too.** When the weekly check or `hippo batch --apply` adds its own files to an older vault's `.gitignore`, the git command the batch prints now includes `.gitignore`, so `git status` ends clean. Any other change you made to `.gitignore` stays out of that command.

## 0.10.45
Two small fixes from a review of 0.10.44.
- **The undo file stays out of git.** In a vault made before 0.10.42, `hippo batch --apply` now adds `.batch-undo.json` (and the weekly check's own files) to the vault's `.gitignore` before writing it, so `git add -A` never commits a copy of your to-dos.
- **Other assistants know when to show the batch.** The MCP server's instructions and the block `hippo connect` prints now say to call `memory_batch` when you ask about your to-dos or the weekly check.

## 0.10.44
Undo that does what it says, one change at a time, and the batch in other assistants.
- **No false snooze after an undo.** A batch undone with `hippo batch --undo` no longer counts as having snoozed its to-dos, so the next batch offers a snooze again, not a drop.
- **The undo message says what happened.** It no longer says that later changes are gone, except after `--undo --force`, when they are.
- **Put back one change.** `hippo batch --undo 3` puts back change 3 alone, while its to-do is still as the batch left it, so it works after other edits, when a whole undo is refused. A snooze put back this way is not remembered as snoozed.
- **The batch in other assistants.** The read-only MCP server has `memory_batch`, the same list as `hippo batch`, so Codex, Cursor and the rest can show it; applying it stays with you.

## 0.10.43
The batch made safe to trust, and it learns what you skip.
- **A to-do others wait for is never dropped.** The batch no longer drops a to-do that another open to-do needs (`@needs`), however long it sat untouched.
- **No snooze from one busy day.** A to-do is snoozed only after being shown in 5 sessions on 3 different days or more, so one written that morning stays put.
- **Undo keeps your later edits.** `hippo batch --undo` is refused when the to-do files changed after the batch (a to-do added or closed since), so nothing of yours is lost; `--undo --force` does it anyway.
- **The weekly trend counts what it says.** Its comparison line now reads "things found", the number found in all sections, while the header counts only the Start here list.
- **Sleep sees known errors shown on a failing command,** the most common case, which the hook logged without its session.
- **The review lists the batch fresh,** since the code in a weekly report from days ago may no longer match.
- **The batch learns from what you skip.** Each `--skip` is remembered by kind of fix; after 3 batches the weekly check offers once to leave that kind out for good (`"automation": { "batchSkip": [...] }`), and those to-dos come to you one by one instead.
- **Snooze, then drop.** A to-do the batch snoozed that comes back still untouched is offered as a drop, not a second snooze.

## 0.10.42
Automation that asks less: one yes for the routine fixes, a short weekly list, and trust earned per kind.
- **One yes for the routine to-do fixes.** `hippo batch` gathers the fixes whose evidence is mechanical: a deadline the to-do's own text names (set as `@due:`), a to-do whose text says it waits on someone (marked `@waiting:`), the newer of two to-dos written word for word the same, a to-do shown at 5 session starts and never touched (snoozed 14 days), one nobody could move for 60 days (dropped), and old closed ones (archived). You see the list and answer once: `hippo batch --apply --check <code>` makes them all, `--skip 2,5` leaves some out, and `hippo batch --undo` puts the to-do files back. In a git vault it prints the commit line for you to run; it never commits. On a copy of a real vault it gathered 4 of the 18 weekly items.
- **A short weekly list.** The weekly check opens with Start here: the batch as one thing, every urgent item (past due, a fix that stopped working, commits only on this computer, a lint error, a contradiction), then others up to `weekly.maxDecisions` (5). The rest can wait for a later week, and the session-start line counts only Start here. What the batch holds is not listed again.
- **What ran by itself.** Each weekly check names what happened without you in the last 7 days (auto-accepted proposals, archived lessons, expired proposals, notes from auto memory, known-error fixes that worked or failed), with the command that undoes each.
- **Offers made once.** The weekly check offers auto-accept when some kinds of proposals have earned it, and turning page hints off when they were shown 20 times or more and opened less than one time in ten. Each offer comes in one reviewed check only. Safety nets are never offered for turning off.
- **Trust earned per kind.** Auto-accept now also needs `review.autoMinKindReviews` (10) of your own reviews of a kind, with 80% kept, so a kind you often turn down always waits for you.
- **One switch.** `"automation": { "writes": false }` stops every automatic write: auto-accept, the archiving of unconfirmed lessons and notes from Claude Code's auto memory.
- **Sleep sees what the memory showed.** Hooks now note the session with each known error, dead end, lesson and out-of-date page they show, and sleep gives the model up to 10 lines of it, so a known-error fix that failed again can become a corrected one when the transcript shows what worked.
- **The last session on this branch.** On a feature branch, the session-start cue names the last session about that branch's work in place of the last session here, without growing.

## 0.10.41
Ready for two weeks of real use: Spanish closing offers, nothing nagging twice, and a list of what never fires.
- **Spanish "done" messages.** "Listo, mandé la factura a Ana", "Terminé el backup", "Pagué la factura" and "Ya está el backup" now offer once to close the matching to-do, as "ya mandé" did. A lone "listo", "hecho" or "done" says it of the part right after it, unless that part moves on ("Listo, ahora mando la factura").
- **Suggested test questions that work on any computer.** The suggestion also says to add its words to the page's aliases, since learned words live only on this computer and the aliases travel in git.
- **Reviewed misses are not counted again.** A missed or suggested search-test question that was in a weekly list you marked reviewed shows again as "seen before" and is not counted, until it changes.
- **What never fires.** `hippo metrics --unused` lists what each background feature did in the last 30 days and names the ones that did nothing, so after two weeks of use you know what to turn off. `hippo metrics` names them in one line once the log covers two weeks.
- **Learned words kept in the page.** `hippo words` lists the search words learned from your messages; `--proven` lists those seen 3 or more times for a page that does not hold them, and the weekly check offers them as that page's aliases.

## 0.10.40
Fewer wrong guesses, and known errors that report whether they still work.
- **No fix learned from a code change.** When Claude edits a file between a failed command and the same command working, the edit was the fix, so no command is proposed as one (a failing test fixed in the code no longer becomes "run the linter, then npm test").
- **Known errors confirmed by use.** When a known error's fix is shown and the command then works, the fix is confirmed. When the command fails again with the same error in 2 or more sessions, with no session since in which it worked, `hippo decay` and the weekly check list it as a fix that may no longer work.
- **Better words for missed questions.** The search test suggests only words few pages use, never generic ones like "first" or "happens"; with none, it suggests the page's title or tldr.
- **An answer key that grows.** The search test, and so the weekly check, suggests one golden question from real use: the page your own words led to most often, among pages no golden question covers, when search already finds it first for them.
- **Closing offers read the right part.** Only the part of a message that says something is done counts, and it must cover most of the to-do's words, so "the login flow is done, now write tests for it" no longer offers to close the tests.

## 0.10.39
Free known errors that are real fixes, and two more ways things close themselves.
- **Known errors from commands, only when it really was a fix.** A suggestion is made only when a failed command later works, and the fix is what ran in between ("run `npm install`, then `npm run dev` again"). A plain retry, a different command that works, or only read-only commands in between (`ls`, `git status`...) make none, and a leading `cd <folder> &&` no longer counts as the command. On made-up cases, none of 7 unrelated pairs became a suggestion, where 6 did before.
- **Their own kind.** They come as `[known-error/command]`, with their own review record: rejecting them never holds back the known errors sleep proposes, they do not count toward the trust auto-accept needs, and auto-accept never takes them. Accepting one still adds its line to `known-errors.md`.
- **Hint opens counted right.** A hint counts as opened only when the same session reads the page within 30 minutes of it, so a page read often for other reasons no longer looks like a hint that helped.
- **Missed questions named.** `hippo bench`, and so the weekly check, names each golden question whose page did not come first, the page that came first instead and the question's words that page lacks, so one alias or tag settles it. Each counts as a thing for you in the weekly list.
- **Done in your own words.** When your message says something is finished ("ya mandé la factura", "I renewed the token") and matches an open loop by the same test as a commit, English and Spanish words counted alike, one line names the loop with its close command, so Claude asks you once. Questions and "not yet" never count. `"loops": { "doneWords": false }` turns it off.
- More English and Spanish words of the same meaning: send, renew, cancel, book, report, contract, call, month and the months.

## 0.10.38
Quieter session starts, search that guesses less, and more learned for free.
- **Shorter session-start lines.** The weekly check and the quick review each take one short line, and a long page the weekly list already names is not named again, so the open to-dos are no longer cut on a busy day.
- **Spanish verbs by their endings.** A Spanish word counts as another form of a word only when both end in a verb ending ("actualizamos" and "actualizar"), so "actual", "desplegable", "configurable" or "publico" no longer turn into "update", "deploy", "setting" or "publish".
- **Typo fixes only from 5 letters, never in hints.** A short word ("cart") is no longer changed into another ("card"), and page hints, which show without being asked for, never use typo fixes.
- **Auto memory without its index.** Lines that only point at a note file (`- [Name](file.md)`) are skipped, and the first run only remembers the lines already there, so old notes are not proposed all at once.
- **Learned words keep learning.** When a page has its 30 learned words, a new word takes the place of the oldest seen only once.
- **Drafts counted by real use.** A hint no longer counts as using a draft page; only opening it or a search that puts it first does.
- **Known errors for free.** When a command fails and a similar command of the same program works within 15 minutes, the pair becomes a `[known-error]` candidate with no model call (two per session at most). `"knownErrors": { "fromCommands": false }` turns it off.
- **Hints that learn.** A page hinted 4 or more times in 60 days and never opened needs twice the score to be hinted again; one opened twice after hints needs a little less.
- **The weekly check shows the trend.** Each list ends with a short comparison with the last one: things for you, the search test, open to-dos, proposals waiting and what sleep spent. It is kept in `.weekly-history.json`, which git ignores.

## 0.10.37
Review with less noise, still your call.
- **A quick review in one line.** `hippo candidates quick` picks the best few pending candidates (3 by default), leaving out likely rejects and anything that needs a careful look, ranked by how often you keep that kind, then those about to expire. Once a day at most, the session start asks Claude to offer them when a task is done, numbered, so you answer in one line ("keep 1 and 3"). The rest wait for `/brain inbox`.
- **Fewer suggested to-dos.** Sleep proposes an open loop only when the session shows it was promised (said it would be done, or asked to be reminded) or has a deadline or a date, never an idea nobody committed to.
- **Draft pages that keep helping.** A draft page found, hinted or opened on 3 or more days in the last 60 is listed by `hippo decay`, and so the weekly check, to be checked and marked verified.
- **A list that keeps growing.** When more to-dos are added than closed (more than 5 beyond in 30 days), `hippo decay` lists the five oldest that could move, with the words to close, snooze or drop each.
- **Claude Code's own memory joins the review.** New notes in Claude Code's auto memory become `[lesson/auto-memory]` candidates after each sleep run (5 per run at most), unless the wiki or the queue already says the same. They are never auto-accepted and stay out of the quick review. `"review": { "autoMemory": false }` turns it off.

## 0.10.36
Search that learns from use.
- **Your words find the page.** A search word also counts, a little less, through other forms of it ("skipped" finds "skip"), a word with the same meaning in English or Spanish from a built-in list of common software and project words ("desplegar" finds "deploy", "factura" finds "invoice", "desplegamos" too), and, when it is on no page, the closest word that is ("deplyo" finds "deploy").
- **It learns from what you open.** When Claude opens a wiki page within half an hour of your message, the message's words become search words for that page, so the next search in your words finds it. Only words are kept, never the message; private text and anything secret-looking is left out. They live in `.search-words.json`, which git ignores.
- **Linked pages.** Pages linked to or from the best match get a small boost.
- **One search for both.** `hippo find` shows the two closest past sessions under the pages, so `hippo recall` is needed only for more.
- **Page hints are on by default.** A message that strongly matches a wiki page or a past session gets one or two lines naming it (120 tokens at most). `"promptHint": { "enabled": false }` turns them off.
- On a copy of a real vault, the right page now comes first for 8 of 10 golden questions, up from 5.

## 0.10.35
The weekly check runs by itself.
- **One prepared list a week.** The first session start after `weekly.days` (7) days runs, in the background and without a model call, the read-only reports the weekly review needs: the review queue sorted, `decay` (pages, to-dos, stashes and branches), `split` with a plan for each long page, `lint`, `conflicts`, closed loops old enough to archive and the free search test. It writes one list, `.weekly-report.md` in the vault (git ignores it), with only the sections that hold something for you.
- **One line at the session start.** The session starts with one line naming the list and how many things it holds, until it is reviewed. Claude goes through it with you, one proposed step per item, and runs only what you agree to. The lint line is left out meanwhile, since the list holds it.
- **The review reads the list.** `/brain inbox` and `/brain lint` use the list instead of running `decay`, `split`, `lint` and `conflicts` again. The review queue is still read fresh.
- **New command:** `hippo weekly` shows the list, `hippo weekly --run` builds it now and `hippo weekly done` marks it reviewed. `"weekly": { "auto": false }` stops the background run.

## 0.10.34
Commands start the next step, so less waits for another command.
- **Accepting a page checks it.** `hippo candidates accept <id> --page <name>` checks that page at once: lint lines about it and contradictions with other pages, so a problem is fixed before you commit rather than found by the weekly lint.
- **A split checks its pages.** `hippo split <page> --apply` checks the hub and its parts itself.
- **Closing a to-do shows the next one.** `hippo loop close` and `drop` end with what `hippo loop next` would pick. It is not counted as picked, so no "you picked this" follow-up comes from it.
- **Set-up in one command.** `hippo init` goes on to `hippo install` (with any of its flags you gave), unless the Claude Code plugin is enabled, the hooks are already there or you give `--no-install`, and ends with `hippo doctor`. `hippo install` also ends with `hippo doctor`. The `/brain` skill runs `init --no-install`, since the plugin brings the hooks.
- **Imported lessons come sorted.** `hippo pack import` names the imported lessons already covered by your pages and the ones saying nearly the same thing, as `hippo candidates tidy` does.

## 0.10.33
From a review of 0.10.32.
- **Fix:** an old branch checked out, in the repository or in a worktree, was offered for deleting, and `git branch -D` refuses it. It is now marked as checked out, with what to do first.

## 0.10.32
From a review of 0.10.31.
- **Branches with their to-do.** Each branch the weekly review lists names the open loop it may be about (a `@when:branch:` reminder for it, or the loop its words match), so Claude proposes the two together: push or finish the branch and keep the loop, or delete it and close the loop.
- **Out-of-date remote.** The branch lists compare with what git last fetched. A repository with a branch listed whose remote branches were not updated for two weeks or more (`decay.fetchDays`) is named, so you can `git fetch` and look again.
- **Fix:** a branch merged on GitHub was listed as not merged until you pulled the main branch. A branch merged into the remote's copy of the main branch is no longer listed.

## 0.10.31
- **Fix:** on Windows, a repository opened as a worktree too could still have its stashes and branches listed twice, when the repository was known by its short folder name (`RUNNER~1`) and the worktree by the long one. Both now give the same real path.

## 0.10.30
From a review of 0.10.29.
- **Work on this computer only.** `hippo decay`, and so the weekly review, lists the local branches whose commits are on no remote branch, the oldest three days old or more (`decay.unpushedDays`), so Claude can ask whether to push them before a disk failure or a deleted folder loses them. Only in a repository that has a remote; a branch pushed once whose remote branch was deleted (merged on GitHub) is left out.
- **Old branches.** It also lists the local branches not merged into the main branch with no commit for 30 days or more (`decay.branchDays`), so Claude can ask whether to finish, keep or delete each; one whose remote branch was deleted is marked "probably merged on GitHub". git runs for this only in the weekly review, never at a session start.
- **The stash note gives the command.** To keep a stash as a to-do, the note gives `hippo loop add`, like the reverted and unfinished notes do.
- **Fix:** a repository opened as a worktree too had its stashes listed twice in the weekly review. They share one stash list, so it is looked at once, under the main repository's name.
- **Fix:** the session-start note said "Stashed a week or more ago" whatever `cue.stashDays` was set to. It now says the days it was set to.
- **Fix:** `hippo metrics` counted the stashes of a repository deleted or moved since as brought back or dropped. They are now left out.

## 0.10.29
From a review of 0.10.28.
- **Old stashes in the weekly review.** `hippo decay`, and so the weekly review, lists the stashes left for two weeks or more (`decay.stashDays`) in every repository a session started in this month, not only the one you open, so one in a project you stopped opening is not lost.
- **What the notes led to.** `hippo metrics` counts the commit and stash notes the session start named and what came of them: reverted commits kept as a dead end, unfinished ones that now have a to-do, stashes brought back or dropped.
- **Fix:** on a busy day the session-start note was cut to its token budget after the commit and stash notes were already counted as named, so the cut ones never came back. Each kind is now one short line with its items under it, an item counts as named only if it made it into the note, and the repository's place is remembered only when every commit note did.
- **Fix:** "Temp sensor readings", "tmp dir cleanup", "Todo app: add filter" and "Fixme parser" counted as unfinished work, so they could not finish a loop either. `TODO`, `FIXME`, `temp` and `tmp` now need a colon or brackets.

## 0.10.28
From a review of 0.10.27.
- **Forgotten stashes.** Changes put aside with `git stash` a week or more ago (`cue.stashDays`) and never brought back are named once at the next session start, with their `stash@{n}` and message, so Claude can ask whether to bring them back or keep them as a to-do. It reads the stash's log in `.git` (no git command runs) and never shows who made the stash.
- **Fix:** a commit marked unfinished (`WIP: checkout form validation`) was named as one that may finish the matching open loop, at the session start and right after a commit Claude ran. It no longer counts as finishing anything.
- **Fix:** a reverted merge offered `Merge pull request #4 from someone/feature-seat-lock` as the dead end. It now offers the branch's words: `the feature seat lock branch (pull request #4)`.
- **Fix:** `WIP` anywhere in a message counted as unfinished, so "Remove the WIP banner" was flagged. Now only a message that starts with it (after a `feat(cart):` prefix too) or has `[WIP]` or `(WIP)` counts.

## 0.10.27
From a review of 0.10.26.
- **Reverted commits.** When a commit was reverted since the last session in a repository (`Revert "..."`), the session-start note names it once, so Claude can ask whether to keep that approach as a dead end, with the `hippo deadends add` command ready. A revert that was reapplied later, or of something already in `dead-ends.md`, is left out, and `deadEnds.enabled: false` turns it off.
- **Unfinished commits.** A commit whose message says the work is not finished (`WIP`, `TODO:`, `FIXME:`, `temp:`, `fixup!`, `squash!`), with no later commit on the same work and no open loop for it, is named once too, so Claude can ask whether to add a to-do. At most two of each, and nothing is added on its own.
- **Fix:** a loop waiting on someone else that a commit may finish was named under the commits and still counted under "Waiting on someone else", and could be asked about again as a follow-up. It is now named once.
- **Fix:** `hippo loop list --limit five` listed every loop, and `hippo loop archive --days ninety` used the default age. Both now say a whole number is needed and do nothing.

## 0.10.26
From a review of 0.10.25.
- **Commits made outside Claude.** Until now only a commit or merge Claude ran was checked against your open loops. The session start now also checks the commits that landed in the repository since the last session there (made by hand, in another editor, or merged on GitHub and pulled) and names up to `loops.maxHints` loops they may finish, with the commit and the close command, plus the reminders that come up only on a branch a merge commit brought in. It reads `HEAD` from `.git` and runs `git log` only when it moved, remembers each repository in `.commit-seen.json` (added to the vault's `.gitignore`), and never names a loop already named after a commit.
- **Skipped often.** A loop passed over with `hippo loop next --skip` on 3 or more days in a month (`decay.skippedDays`) is listed by `hippo decay`, and the weekly review proposes a snooze, a wait, a smaller first step or a drop. `hippo metrics` counts the skips.
- **Fix:** `hippo loop next --quick --skip <the only small loop>` told you to mark a loop as quick; it now says the small ones were skipped.
- **Fix:** `--skip` with no words after it (or another option there) was ignored, or took the option as the words; it now says which words to give, and skips nothing.
- **Fix:** the `hippo` help and the reference table left out `loop add --project`, `--after`, `--needs`, `--small` and `--force` and `loop list --limit`; the guide for other assistants now says `memory_next_loop` takes `quick` and `skip`.

## 0.10.25
From a review of 0.10.24.
- **Each loop once in the session-start note.** A loop freed by a dropped loop and picked by `hippo loop next` showed three times: in the list, as "No longer held" and as "Picked last time". A loop with a line of its own is now left out of the list, and "Picked last time" is left out when another line already names it.
- **Something else.** `hippo loop next --skip <words>` (and `skip` in `memory_next_loop`) gives the next best loop when you do not want the first, without snoozing or changing anything, and the skipped one is not brought back at the next session start.
- **Sleep marks quick to-dos.** When a session calls a new follow-up quick, or it is one small step (one reply, one rename, one check), the loop sleep proposes ends with `@size:small`, so `hippo loop next --quick` has more to pick from.

## 0.10.24
From a review of 0.10.23.
- **Lint leaves closed to-dos alone.** A bad `@due`, `@after`, `@every` or `@size` on a closed line was warned about, though nothing reads a closed loop's tags. Only open loops are checked now.
- **A lighter `/brain`.** Its instructions had grown to 11.6 KB, read in full on every use. The open-loop details moved to `loops.md`, which `/brain` reads only when loops come up, so every other use reads about 3 KB less.
- **The pick is not lost.** When the loop `hippo loop next` picked is still open and unchanged at the next session start in its project, the note names it once (`cue.pickedDays`, 7). A due one is left out, since it already leads the note.
- **Docs.** `/brain` says that this project's loops come before older ones in `hippo loop next`, and the README says you can ask what to do next.

## 0.10.23
From a review of 0.10.22.
- **`hippo loop next` says when the blocker was dropped.** A loop freed because the loop it needed was dropped was shown with "the loop it waited for is closed", as if that work were done. It now says the loop was dropped, not done, so you check this one is still wanted.
- **Unknown sizes are no longer lost.** `@size:quick` (any value but `small`) was taken out of the loop's text and ignored without a word. It now stays in the text, and `hippo lint` says only `@size:small` is read.
- **Other assistants can mark a quick to-do.** `memory_update_loop` takes the action `small` (with `off` to take it away), as `hippo loop small` does.
- **The weekly review covers every list of stuck loops.** `/brain lint` now proposes what to do with the branch reminders whose branch is gone and the loops freed by a dropped loop, both of which `hippo decay` already listed.
- **The review proposes quick to-dos.** When fewer than three loops are marked small, it proposes marking up to three short, concrete ones, so "something quick" has one to pick.
- **`hippo metrics` counts "what should I do next".** It shows how often `hippo loop next` (or `memory_next_loop`) was asked, how often for a quick one, and how many of the loops it picked were done since.

## 0.10.22
From a review of 0.10.21.
- **Merges with options.** `git merge -m "message" feat/x` (or `-s`, `-X`) read the message as the branch, so the reminders of the merged branch never came up. Options that take a value are skipped now, and `gh pr merge --repo owner/app 12` no longer names `owner/app` as the branch.
- **`hippo loop next` leaves trigger reminders alone.** It suggested a reminder meant only for when you touch something (`@when:`), because it was the oldest. Those now come up only on their trigger, as in the session-start note.
- **`hippo loop next` prefers this project.** Inside one repository it suggested another project's to-do. This project's loops now come before the rest.
- **The log trim runs once.** Two sessions ending at the same moment both copied the same old entries to `.access-log-archive.jsonl`, so `hippo metrics` counted them twice. A lock lets only one do it.
- **`memory_next_loop`.** Other assistants get the same pick as `hippo loop next`.
- **Quick to-dos.** `hippo loop small <words>` marks a loop as quick (`@size:small`, shown as `[small]`), `hippo loop add ... --small` adds one, and `hippo loop next --quick` picks only among them.
- **Freed by a drop and forgotten.** `hippo decay` lists a loop freed because the loop it needed was dropped, when it is still untouched `decay.freedDays` (7) days later.

## 0.10.21
From a review of 0.10.20.
- **The access log stays small.** `.access-log.jsonl` only grew, and every session start read all of it (a 100,000-line log took about 160 ms). Once it is over 1 MB, the end of a session moves entries older than `decay.accessKeepDays` (365) to `.access-log-archive.jsonl`, keeping the newest entry for each loop and page, so waits, reads and ready marks still count. `hippo metrics` reads both files.
- **A dropped loop does not free the next one as "ready".** Dropping a loop another `@needs` said "Now ready", and the next session start said "Ready now", as if the work were done. Both now say "No longer held", and Claude asks whether to start the loop or drop it too.
- **Branch reminders for other assistants.** `memory_open_loops` never named `@when:branch:` reminders, because it did not pass the git branch. It now uses the branch of the folder given as `context`, else of the folder the server runs in.
- **Merged branch reminders.** When a `git merge` or `gh pr merge` of a branch lands, the note after the command names the reminders that come up only on that branch once, with the close command, since they will not come up again.
- **The commit note names what waits.** A loop the commit may finish is shown with the loops that `@need` it, so you know closing it lets them move.
- **`hippo loop next`.** Names one open loop to do now and why: due first, then one whose trigger matches here, then one just freed, then the one free to move the longest. It skips snoozed, held and waiting loops. `/brain` runs it without a prompt when you ask what to do next.

## 0.10.20
From a review of 0.10.19.
- **Loops that need each other.** Two loops whose `@needs` named each other were both hidden for good: the cue only counted them and `decay` skipped them. Neither is held now, and `hippo lint` says they wait for each other.
- **Needing a repeating loop.** A loop that needed an `@every` loop never became ready: closing the repeat added its next copy, which held it again. Once the copy open when the loop was written is closed, the next copy no longer holds it.
- **A loop that can move again is not old at once.** After `hippo loop wait --off`, or when the loop it needed was closed, the cue brought it up as "still open after 60 days". Its age as an old loop (in the cue and in `decay`) now counts from the last day it could not move.
- **Closing from sleep says what is ready.** Accepting a loop update that closes a loop now names the loops that waited for it, as `hippo loop close` does.
- **Ready now.** The next session start names a loop freed from `@needs` once, however the loop it needed was closed (a command, an accepted update or a hand edit).
- **Branch reminders whose branch is gone.** `hippo decay` lists `@when:branch:` reminders a week old or more whose branch is in none of the repositories it knows, since they can never come up.
- **README.** Says that a to-do waiting on someone, or on another to-do, stays out of the way until it can move.

## 0.10.19
From a review of 0.10.18.
- **A reworded wait keeps its start.** When a waiting loop was reworded (by hand or by an accepted loop update), the cue forgot when the wait began and asked about it at once, counting from the loop's own date. The wait now keeps its start day.
- **Sleep can end a wait.** When a session shows the reply came, sleep proposes taking `@waiting` off. Before, a rewrite kept the tag, so a loop whose next step was yours again stayed hidden.
- **A broken quote is caught.** `@waiting:"the landlord` with no closing quote showed as "waiting on "the"; it is no longer read as a name, and `hippo lint` reports it (also for `@needs` and `@when`).
- **The same name keeps the count.** `hippo loop wait <words> --on dana` on a loop already waiting on dana changed nothing but restarted the follow-up count; it now says so and leaves it.
- **Wait hints.** `hippo decay` lists loops whose text says they wait on someone ("wait for the owner's review", "esperando respuesta") but have no `@waiting`, with the command to mark them.
- **`@needs`.** A loop that can start only after another: `hippo loop add "<text>" --needs "<words>"`. It stays out of the cue until that loop is closed, `hippo loop list` shows it as `[after: ...]`, and closing the other loop says it is now ready. `memory_add_loop` takes `needs` too.
- **Branch reminders.** `@when:branch:<name>` (or `branch:release/*`) comes up when a session starts on that git branch, or a command switches to it.

## 0.10.18
From a review of 0.10.17.
- **The review can run `hippo decay`.** Step 5 of the weekly review asks for `decay`'s new sections, but the review skill blocked every `decay` command. It may now run `decay` and `hippo loop list`; `decay --apply` and `--restore` stay blocked.
- **Ignored reminders need several days.** A busy day of 10 sessions listed a loop added that morning as passed over. A loop must now also have been shown on 5 different days (`decay.ignoredDays`).
- **`reopen` keeps the note.** A loop closed as `done 2026-12-01 (they paid by phone)` came back without its note; the note now stays.
- **Line endings in the archive.** A new `open-loops-archive.md` was always written with LF; it now matches `open-loops.md`.
- **Follow-up nudge.** A loop that has waited on someone for 7 days (`cue.followUpDays`) is named once in the cue, and Claude asks whether to follow up. The wait counts from the day `hippo loop wait` set it.
- **Sleep notices a wait.** When a session shows that a loop's next step is now someone else's, sleep proposes a loop update that adds `@waiting:`; a new loop it proposes can carry one too. Accepting one keeps the loop's other tags.
- **Other assistants can mark a wait.** `memory_update_loop` takes `wait` (with `on`, or `off`), and `memory_add_loop` takes `waiting`, when `mcp.editLoops` is on. The weekly review reads `hippo loop list` instead of the whole `open-loops.md`.

## 0.10.17
From a review of 0.10.16.
- **Private text stays out of new loops.** `hippo loop add "call the bank about <private>card ...</private>"` wrote the private part into `open-loops.md`. It is now written as `[private]`, as everywhere else, in the text and in `--when`; `memory_add_loop` does the same.
- **The cue points to the list.** Its "...and N more" line sent Claude to the whole `open-loops.md`; it now says `hippo loop list`, which shows only the open loops.
- **No more `@repeated` in view.** A reopened repeat showed its bookkeeping tag in the cue and the list. The tag stays in the file and is no longer shown.
- **Reminders passed over.** The session-start hook logs which loops the cue showed. `hippo decay` lists the ones shown in 10 or more sessions and never changed (`decay.ignoredShows`), and the review proposes closing, snoozing or dropping each.
- **Waiting on someone else.** `@waiting:dana` marks a loop whose next step is another person's: `hippo loop wait <words> --on dana` (or `--off`), `hippo loop add ... --waiting-on dana`, `hippo loop list --waiting`. The cue only counts these unless one is due, `decay` never lists them as old, and `hippo metrics` counts them.
- **`hippo loop archive`.** Moves loops closed more than 60 days ago (`loops.archiveDays`) to `open-loops-archive.md`; a dry run unless `--apply`. Nothing is deleted: `reopen` and `hippo metrics` read the archive too, and `decay` says how many could move.

## 0.10.16
From a review of 0.10.15.
- **The project name is not a shared word.** `hippo loop add "fix login bug"` in a project called qu-hay was refused as a copy of "fix the signup bug on mobile safari", because the project's name counted as two shared words. It no longer counts, as in `hippo decay`.
- **`add` checks the snooze day.** `hippo loop add --after` took a day in the past. It now needs a day after today, as `hippo loop snooze` does, and notes when `--after` comes after `--due`.
- **The guide for other assistants is current.** It said the MCP server can never write; it now explains `mcp.editLoops`.
- **`hippo loop list`.** The open loops only, in the session-start order, narrowed by words or `--project`. `/brain loops` uses it instead of reading the whole file with its closed lines (on a real vault, about 2,300 tokens instead of 4,400, or about 430 for one project).
- **`hippo loop reopen`.** Opens a loop closed or dropped by mistake. For a repeat, it takes out the next copy the close added when that copy is untouched.
- **`memory_add_loop`.** Other assistants can add a to-do you ask for, with the same near-copy check, when `mcp.editLoops` is on.

## 0.10.15
From a review of 0.10.14.
- **A named day stays once it passes.** A deadline a loop's text names went to the top of the cue and then vanished the day after it passed. It now shows as overdue for a week (`hippo decay` keeps listing it for 30 days). A day on the loop's own date ("tried the 2026-12-15 release") is what happened, not a deadline, and no longer counts as due.
- **Tidy knows a loop was closed.** A loop update proposed by a session stayed in the review after you closed that loop by hand or with `hippo loop`. `candidates tidy` now puts it with what is already covered.
- **`hippo loop` reads the text, not the date.** `hippo loop close 2026` matched every loop by its date. Only the loop's own words count now, and a message of only common words ("the") gets a clear answer.
- **The command is ready.** The commit note and the cue's old-loop line now give the `hippo loop close` (or snooze, or due) command with the fewest words that pick out that loop.
- **`hippo loop add`.** Adds a loop in the file's format, with today's date, the project and any tags, and refuses a near-copy of an open loop unless `--force`.
- **To-do health.** `hippo metrics` shows open loops (old, due soon, snoozed) and how many were added, done and dropped in the last 30 days, with a note when the list grows faster than it is worked through.

## 0.10.14
From a review of 0.10.13.
- **Back from snooze.** When a loop's `@after:` day came, an old loop stayed among the older ones, so it rarely showed. It now goes to the top of the cue for `cue.dueDays`, marked "back from snooze".
- **The folder name is a whole word.** In a folder named `app`, a loop with "Approve" in it went up the list. The name now matches whole words only.
- **A repeat's copy drops the snooze.** The next copy of a snoozed repeat kept the old `@after:`, so it could stay hidden past its due day. It no longer does, and `hippo lint` warns about a snooze that ends after the due day.
- **A day in the text counts as due.** The cue asked every session whether to add the same named day as `@due:`. A day the text names now counts as the loop's due day, shown as `[due in 5 days, the day its text names]`, with no question; `hippo decay` still lists them for the review.
- **Merges in any language.** The commit note missed merges when git printed in Spanish or another language; git's list of changed files now counts too.
- **`hippo loop`.** Close, drop, snooze or date one open loop by a few of its words; it refuses when several match. Other assistants get `memory_update_loop`, only with `"mcp": { "editLoops": true }`.
- **To-dos written twice.** `hippo decay` lists open loops in the same project that look like the same to-do (`decay.loopDupes`, 40% of their words alike), and the review proposes merging them.

## 0.10.13
From a review of 0.10.12, on a real vault where 44 of 52 open loops were over a week old and none had a due day.
- **A repeat adds one copy, ever.** Editing the text of a repeating loop's new copy made the next session start add another, every session. The closed line's `@every` now becomes `@repeated` once its copy is added (a 0.10.12 vault gets the mark too).
- **A dropped repeat stops.** A repeating loop closed as `dropped YYYY-MM-DD` came back, with "dropped" in its text. It now stops, and a note after `done YYYY-MM-DD` is no longer copied.
- **The commit note needs a commit.** After `git commit` with "nothing to commit", a merge that was already up to date or one that hit a conflict, the note still named a loop from the `-m` text. It now needs git's or gh's own line that the work landed.
- **Due days found in the text.** A loop whose text names a day ahead but has no `@due:` gets that day offered: the cue names the soonest one once, `hippo decay` lists them all, and the review proposes them.
- **Snooze.** `@after:YYYY-MM-DD` keeps a loop out of the cue, its reminders, `decay` and the review until that day; the cue header counts snoozed loops, other assistants see them last with the day they come back, and the old-loop prompt now offers a snooze.

## 0.10.12
From a review of 0.10.11.
- **Split keeps Windows line endings.** `hippo split --apply` on a page saved with CRLF line endings (Windows with `core.autocrlf`) wrote `\r\r\n` into the hub. It now writes the page's own line ending only.
- **A second split adds to its parts.** Splitting a page again once it grows used to stop with "a page named ...-history already exists". It now adds the new sections to the parts an earlier split of that page made, with no second index or `## Parts` line. A name taken by any other page still stops it.
- **Dates on your own clock.** Dates (new loops, closed loops, episodes, logs, `[due today]`) used UTC, so in the evening in the Americas they were already tomorrow's. They now follow the computer's local day. Timestamps in the JSON logs stay in UTC.
- **Repeating loops.** `@every:week` (or `day`, `month`, `year`, `2w`...) on an open loop: closing it adds the next copy, due one interval later, by a loop update at once or at the next session start after a hand edit. `hippo lint` reports a repeat it can't read.
- **Done by a commit.** After a `git commit`, `git merge` or `gh pr merge` succeeds, an open loop whose words the message or branch covers is named once, so Claude asks whether to close it. Nothing is closed without you. `loops.commitCheck: false` turns it off.

## 0.10.11
From a review of 0.10.10 on a real vault, where 47 of 52 open loops never showed at session start.
- **Due dates on open loops.** Add `@due:YYYY-MM-DD` to a loop. From a week before (`cue.dueDays`), it goes to the top of the session-start cue as `[due in 5 days]` or `[overdue by 2 days]`, even while it waits for a `@when:` trigger. `memory_open_loops` and the trigger reminders show the same label, a loop update keeps the date, `hippo decay` lists overdue loops, and `hippo lint` reports a date that is not real.
- **Old loops come back.** The cue lists the newest loops, so older ones could stay unseen for good. When it leaves loops out, it now adds one of them older than `cue.oldLoopDays` (7) as an extra line, this project's first, a different one each hour, and Claude asks once whether to close, keep or date it. `hippo decay` lists loops older than `decay.loopDays` (30), and the `/brain inbox` review proposes a verdict for them.
- **Plan check.** When Claude leaves plan mode, the plan is matched against your dead ends, lessons, known errors and `@when:` reminders, with no model call. What fits comes back as a short note before any code is written. `guard.planCheck: false` turns it off.
- **Long pages, handled.** New `hippo split`: with no page it lists pages over `size.maxPageTokens`; with a page it shows a plan (dated sections to `<page>-history`, `--own "Heading"` for a page of its own, `--keep "Heading"` to leave one), and `--apply` writes the parts, a short hub with a `## Parts` list, the index lines, a log entry and fixed `[[page#Heading]]` links. The session-start cue names a long page from the weekly lint report, and an edit to one gets a short note, so Claude offers the split once. The `/brain inbox` review proposes splits too.

## 0.10.10
From a review of 0.10.9.
- **An option with no value says so.** An option that takes a value but got none (`hippo decay --apply` with no page, `hippo recall x --project` with no name, `--out`, `--max`, `--fix` and the like) now stops with one line and exit code 2, instead of being ignored. Before, `hippo decay --apply` with no page only printed the report.

## 0.10.9
Docs only.
- **Help text.** `hippo help` now lists `--project` for `recall`, `auto` for `candidates`, and `check` for `errors` and `deadends`; `docs/reference.md` lists `undo` and `auto` with `candidates`.

## 0.10.8
From a review of 0.10.7.
- **Past sessions by project, wherever they started.** `hippo recall --project <name>` now also finds sessions that edited files in that project, not only those started in it, so a session started in the home folder that worked on a repo is no longer left out.
- **Docs.** `--project` is listed with `hippo recall` in `docs/reference.md`.

## 0.10.7
From a review of 0.10.6.
- **One repo, listed once.** A repo written in two letter cases in the same session (as Windows allows, `E:\Proj\Shop` and `e:\proj\shop`) is now listed once in the episode's projects, and sleep reads its docs once.

## 0.10.6
From a review of 0.10.5: project features now work when Claude Code starts in your home folder.
- **Project from the files you edited.** A session started in the home folder (which is no project) used to propose open loops and dead ends with no project. Sleep now tags them with the one repo whose files the session edited, and lists the repos it edited in the episode.
- **One tag for a family of repos.** A tag such as `(qu-hay)` now counts for `qu-hay-web` and `qu-hay-api` too (a name that starts with the tag and a dash; tags shorter than 3 letters must match exactly), in the session-start cue, `memory_open_loops` and dead-end hints.
- **Sleep sees the dead ends of the repos you worked in,** not only of the folder the session started in, so it can say when one no longer holds.

## 0.10.5
From a review of 0.10.4.
- **No false "gone" note after a cleanup.** A code file removed in the same commit that updated the page naming it (or before that commit, the same day) no longer makes `decay` and the stale-page note call the page out of date. The tie is settled by the commit times in the vault's git history.
- **Lessons are left out of the code check.** The file a lesson names is where its mistake was seen, so a later change to it does not flag the lesson; sessions confirm or break lessons instead, as before.
- **Pages opened by other assistants count as reads.** `memory_read_page` is logged as a read, like the read hook, so it counts in `hippo metrics` and toward a procedure that is worth a skill.
- **Searches counted once.** `hippo metrics` counts each `hippo find` or `memory_find` search once (it counted up to three per search before), including searches that found nothing.
- **Docs.** The Windows path example in `docs/reference.md` shows single backslashes.

## 0.10.4
From a review of 0.10.3.
- **The vault's own name is not a project.** A page that mentions the vault's folder name (say "brain") no longer stops `decay`, the stale-page note and sleep from checking the code it names in your other repos.
- **No stale-page note on archived pages.** Opening a page in `wiki/archive/` adds nothing.

## 0.10.3
From a review of 0.10.2.
- **The stale-page note through MCP too.** `memory_read_page` now starts with the same note as the read hook when code the page names changed after it.
- **Edited files stay in their project.** A page that names a project is reviewed by sleep only for files edited in that project, so a common path such as `src/index.js` edited elsewhere does not pull it in.
- **Metrics count the notes.** `hippo metrics` shows how many stale-page notes were shown.

## 0.10.2
Pages that describe code now find out when the code moves on, during the session and not only in `hippo decay`.
- **A note when you open a stale page.** When Claude opens a wiki page that names a code file which changed after the page's last update (or is gone), the read hook adds a short note, once per session: check the code before relying on the page, and offer to update it.
- **Sleep checks the pages you touched.** When a session edited a file that a page names, sleep shows that page to the model first, so it can propose a correction if the page no longer matches. Only the paths of edited files are read, never what was written. `decay.watchFiles: false` turns both off.
- **Windows paths.** A page that writes a path as `src\lib\cart.ts` is checked like `src/lib/cart.ts`.
- **Undo and the expiry warning.** A candidate you bring back with `candidates undo` is no longer called about to expire at session start.

## 0.10.1
From a review of 0.10.0.
- **Origin is stricter.** A short message of yours no longer marks a long proposal as yours: your words have to cover most of the proposal.
- **Undo lasts.** A candidate you bring back with `candidates undo` starts a new 30-day wait instead of expiring again at the next sleep.
- **Expired is not reviewed.** A session whose candidates only expired is consolidated again when it grows.
- **Fewer false alarms in decay.** A page that records a file's removal is no longer flagged once it was updated after the removal.
- **A warning before expiry.** The session-start cue says how many candidates leave the queue within 3 days.

## 0.10.0
Five additions that make learning follow your reviews and keep the memory honest about what changed.
- **It learns from your reviews.** Once you have decided 20 candidates of one kind and kept fewer than 30% of them, sleep proposes at most one of that kind per session, and only one your own words in the session back. `hippo metrics` and `candidates stats` show the rate per kind and what is held back. Settings: `review.learnFromReviews`, `minKindDecisions`, `minKindRate`.
- **Each candidate says where it came from.** An `origin:` line says whether your words back it, the session worked it out, or it may rest on outside content the session read (a web page, another MCP server, a network command). Only the kind of tool is recorded, never what it returned. `candidates list` marks outside ones, the review checks them against the source, and auto-accept never takes one.
- **Old candidates expire.** A candidate unreviewed for 30 days (`review.expireDays`) leaves the queue when sleep runs. It counts as neither accepted nor rejected and may be proposed again; `candidates list --expired` shows them, `candidates undo <id>` brings one back, and `candidates expire` runs it now.
- **The answer key stays out of search.** The golden-questions page names every question and its answer page, so it ranked first for most questions and filled prompt hints. Search, prompt hints, sleep's page review and `memory_find` now leave it out unless you search for "golden".
- **Pages whose code changed are flagged.** `hippo decay` lists a page that names a code file (such as `src/lib/cart.ts`) which changed in its git repo after the page's `updated:` date, or is gone from it. It looks in the vault's repo and the repos your sessions ran in, and skips a path it cannot place in exactly one repo. `decay.watchFiles: false` turns it off.

## 0.9.5
From a review of 0.9.4: the Mac check, the inbox notes and the session-start cue.
- **The Mac check runs weekly and on demand.** GitHub often never assigns a macOS machine, and the job is cancelled after 15 minutes without running a test, so a commit with nothing wrong showed a red check. The macOS tests now run every Monday and from the Actions tab (Run workflow); Linux and Windows still run on every change.
- **A review of notes only is remembered.** A review was remembered only when it recorded a decision on a candidate, so after reviewing just your `inbox.md` notes the cue kept counting the ones you kept. `hippo candidates done` ends a review, and `/brain inbox` runs it last.
- **A search tells new notes from kept ones.** `hippo find` and `memory_find` called every note unreviewed; a note you kept at a review is now listed as kept.
- **The cue keeps its last line.** Over its token budget the cue was cut from the end, so the line on how to search the memory and verify it went first. It now lists fewer open loops before cutting anything, and that line always stays.

## 0.9.4
From a review of 0.9.3: three small fixes around the inbox notes and manual installs.
- **A note you keep stops being counted.** The session-start cue counted every note in `inbox.md`, so one you chose to keep for later showed as waiting in every session. It now counts only the notes added since the last review (a review is remembered when it records its decisions).
- **A search finds your notes.** `hippo find`, and `memory_find` for other assistants, also list a matching note from `inbox.md`, marked as not reviewed yet.
- **`hippo doctor` sees out-of-date skills.** A manual install copies the skills, so after a `git pull` they stayed as they were. Doctor now compares them with the current ones and says to run `hippo install` again; the reference says how to update. The plugin is not affected.

## 0.9.3
From a review of 0.9.2: one gap closed and one connection made.
- **Your inbox notes get reviewed.** Notes in `inbox.md` (yours, or a lesson Claude offered to jot there) were never read again: `/brain inbox` only looked at the review queue. It now proposes what to do with each note in the same list (a lesson, an open loop, a source to ingest, or keep it), removes a note once it lives elsewhere, and the session-start cue says how many notes are waiting.
- **The review skill cannot repair links on its own.** `brain-review` blocked `lint --fix-links` only when the flag came right after `lint`; with `--vault` first it ran without asking. Any `lint` with `--fix-links` or `--report` is now blocked there, whatever the order.
- **`hippo help`** says that `install` adds both skills.

## 0.9.2
From a review of the hooks and the skill: reminders now reach PowerShell commands, and reviews cost the main conversation less.
- **Reminders for PowerShell commands.** On Windows, Claude Code runs commands with a PowerShell tool as well as Bash. The hooks listened only to Bash, so a dead end, a lesson's trigger, a `@when` reminder or a known error's fix never showed for a PowerShell command. They now listen to both, and "is not recognized as the name of a cmdlet" counts as an error. With `hippo install`, re-run it (`hippo doctor` says so); the plugin gets it on update.
- **Forked sessions get the cue.** A session forked from another one now starts with the same short cue as a resumed one.
- **The skill understands other languages.** `/brain` lists example requests in Spanish and Portuguese, so Claude picks it up when you ask in those words.
- **Fewer permission prompts.** While `/brain` is active, its read-only commands (find, recall, the candidate list, errors and dead ends lists, metrics, conflicts, doctor) run without asking. Anything that writes still asks.
- **Reviews in a separate context.** A new `brain-review` skill reads the review queue, or does the semantic lint pass, in its own context and returns only the numbered list of proposed verdicts or findings. It cannot accept, reject, archive or edit anything; you decide in the main conversation as before.

## 0.9.1
From a review of 0.9.0: four small fixes, nothing in how Hippocampus behaves changes.
- **CI tests Node 26**, the newest long-term-support release, on Linux, Windows and macOS, besides Node 22 everywhere and Node 24 on Linux.
- **The settings example lists every setting.** `sleep.inputChars`, `sleep.turnChars` and `sleep.quietMinutes` were missing from it in `docs/reference.md`; a test now fails if the example and the defaults in the code differ.
- **The code is plain ASCII everywhere.** One comment had an accented letter; the test that checked one file now checks every file in `src`, `hooks` and `bin`.
- **`npm run typecheck` works on any machine.** It installs the same pinned TypeScript that CI uses (without saving it to `package.json`) and then checks the code. CI now runs that same command.

## 0.9.0
Node 22 is now the minimum, and CI type-checks the code.
- **Node 22 or newer.** Node 18 and 20 are past end of life (March 2025 and March 2026). `hippo doctor` now asks for Node 22, and CI tests Node 22 and 24 on Linux, Windows and macOS. Nothing in the code needs Node 22 yet, so an older Node keeps working until it does, but it is no longer tested.
- **Type-checked JavaScript.** CI runs the TypeScript compiler over the plain JavaScript (`tsconfig.json`, `checkJs`, `npm run typecheck`). There is still no build step and nothing to install: TypeScript is fetched in CI only. The check found no bug; a few JSDoc type notes were added where the compiler could not infer a type.

## 0.8.8
From a review of 0.8.7: two improvements to how open loops are listed.
- **Other assistants get a shorter, better-ordered list.** The MCP `memory_open_loops` returned every open loop, oldest first, and put first only the ones whose trigger matched the context. It now uses the same order as the session-start cue (trigger matches, then loops tagged with the project, then newest first) and lists 15 at most, with a count of the rest; `limit: 0` lists them all. On a list of 47 loops that is less than half the text.
- **A tie goes to the newest loop.** When loops match equally well, the related loops sleep shows the model and the loops, dead ends and known errors `hippo find` lists now prefer the newest instead of the oldest.

## 0.8.7
From a review of 0.8.6: one fix and one improvement.
- **A new fix for a known error is not lost.** When a session fixed an error that is already in `known-errors.md` another way, sleep dropped the new fix without a word. It now queues a `[known-error-update]` with the old and the new fix; accepting it replaces the fix on that line (the error is kept, and its `added:` date is refreshed). It is never auto-accepted, a refused fix is not proposed again, only one waits in the queue per error, and `hippo candidates tidy` marks it covered once the error is gone from the file.
- **The cue shows the newest open loops first.** At session start it listed the five oldest loops, so a long list showed the same ones every time. Loops whose trigger matches the project, then loops tagged with the project, still come first; within each group the newest now comes first.

## 0.8.6
From a review of 0.8.5: one fix and one link between features.
- **A task that comes back can be proposed again.** Sleep now treats only loops done in the last 30 days as known, so a recurring task (renewing a certificate) is no longer dropped forever once done. A note after the done date (`done 2026-12-07 (merged)`) is ignored when comparing.
- **Old known errors come up for a check.** New lines in `known-errors.md` end with `| added: YYYY-MM-DD`, and `hippo decay` lists a known error older than 180 days (`decay.knownErrorDays`) that no failing command, prompt, `hippo find` or other assistant brought up in that time, the same way it does for dead ends. Lines written before have no date and are never listed. Hooks and searches now log which known error they showed, so decay can tell.

## 0.8.5
From a review of 0.8.4 against a real review queue, where most rejected open loops were duplicates or already done: two fixes, one change and one link between features.
- **No second copy in the queue.** Sleep no longer proposes a loop, lesson, dead end or known error that an earlier session already put in the review queue and you have not decided yet. Once you decide, the usual rules apply (a rejection keeps blocking it, an accepted one is listed).
- **A loop already done is not proposed again.** Loops marked `- [x]` in `open-loops.md` now count as known, so a session that only mentions finished work does not reopen it. Loops are compared by their words without the date, project or trigger, keeping short words such as "api", and "retries" matches "retry".
- **Fewer loops per session:** at most three (was five), and none about the upkeep of the memory itself (committing the vault, reviewing candidates, running lint).
- **A dead end found by search counts as in use.** When `hippo find` or another assistant's `memory_find` lists a dead end, `hippo decay` no longer lists it as old.

## 0.8.4
From a review of 0.8.3: two fixes, one check and one link between features.
- **A hint cut for lack of room is not lost.** The hints at a prompt, before a command and on a read have a small token budget. A hint that did not fit was still marked as shown, so it never came back in that session: a known error's fix pasted into a prompt next to a reminder and a dead end was cut and then skipped after the failing command too. Now a hint counts as shown only when it is in the output, and at a prompt the known error's fix comes first.
- **A rejected known error is not proposed again**, as was already the case for lessons, loops and dead ends.
- `hippo doctor` checks that the prompt hook is registered on a manual install.
- **Other assistants find more.** The MCP `memory_find` lists matching dead ends, open loops and known errors after the pages, like `hippo find`.

## 0.8.3
From a review of 0.8.2: two fixes, three links between features and two automations.
- **Reminders come back after `/compact` or `/clear`.** A lesson, dead end, known error or `@when` reminder was shown once per session and never again, even after compaction or `/clear` had removed it from Claude's context. Both now reset that session's list, as they already did for the read guard.
- The auto-accept notes in the code and docs now say it can accept dead ends too (0.8.2 added that).
- **A pasted error brings back its fix.** When your message holds an error that matches `known-errors.md` (pasted from a terminal or a log), the prompt hint adds the fix, once per session, as a failing command already did.
- **Reading a file brings up its reminder.** An open loop with `@when:src/billing.js` now shows when Claude reads that file, not only when it edits it.
- **`hippo metrics` counts known errors looked up by another assistant** through the MCP server, apart from those shown by the hooks.
- **`hippo lint` names lines the hooks would skip**: a line in `known-errors.md`, `dead-ends.md` or `open-loops.md` that looks like an entry but is not in its form.
- **The compaction summary keeps approaches tried and dropped**, with why, so a long session does not try them again after `/compact`.

## 0.8.2
From a review of 0.8.1: four fixes, four links between features and three automations.
- **The home folder is no project.** A dead end noted from your home folder or a drive root was tagged with your user name and showed at the start of every project. Now it gets no project, and a project only matches folders below your home folder.
- **`hippo deadends add` tags the repository**, as sleep does, so running it in `repo/src` notes it for `repo`.
- **Windows line endings are kept.** Adding or removing a dead end or a known error, adding an open loop, and undoing an auto-accepted line keep a file's `\r\n` endings, so git shows one changed line instead of the whole file.
- The brain skill tells Claude how to note a dead end (`deadends add`).
- **Accepting an open loop writes it.** `hippo candidates accept <id>` on an `[open-loop]` adds `- [ ] YYYY-MM-DD (project) text` to `open-loops.md`, with the session's repository as the project; one already open is not added twice. It was the one single-line kind still copied by hand.
- **Open loops follow the repository too.** In `repo/src`, the cue puts loops tagged `(repo)` first and a `@when:repo` loop shows, and sleep counts them as the session's loops.
- **A dead end from another project says so**: the hint before a command or at a prompt starts with "(from project x)".
- **`hippo find` lists matching open loops** with the dead ends and known errors.
- **Auto-accept can accept dead ends.** With `review.autoAccept` on and trust earned, a new `[dead-end]` line can be accepted like a known error; `hippo candidates undo <id>` removes the line.
- **`hippo metrics` counts known errors**: how many are listed and how often their fix was shown after a failing command.
- **`hippo decay` leaves out old dead ends still in use**: one that a hook or another assistant brought up within `decay.deadEndDays` is not listed to re-check. The access log now keeps a dead end's words, so this survives lines moving.

## 0.8.1
From a full review of 0.8.0: four fixes and five links between features.
- **Dead ends follow the project, not the folder.** A dead end belongs to the session's git repository, so the cue shows it in `repo/src` too, and two repositories never mix because a subfolder shares a name. A home folder or drive root kept in git does not count as a project. The "last session here" line also counts a session run in the folder you are now inside.
- **Two-word dead ends give a hint.** "Eventbrite API" now matches a command or prompt that has both words; before, only dead ends of three words or more could.
- **Dead ends that no longer hold are proposed for removal.** Sleep sees the project's listed dead ends (`sleepContext.deadEnds`, 10 by default) and, when a session shows one now works or its reason is gone, proposes a `[dead-end-remove]`; accepting removes the line. It does not propose the same dead end again.
- **`hippo find` lists matching dead ends and known errors** under the pages, so "did we try X?" finds them.
- **`hippo decay` lists dead ends older than 180 days** (`decay.deadEndDays`) to re-check.
- **Other assistants see dead ends.** The MCP server has `memory_dead_ends` (by approach, or by project with `context`), and `hippo connect` and the server instructions mention it.
- **`hippo metrics` counts triggered reminders** (`@when:`) shown when their word, command or file came up, and keeps dead ends looked up by another assistant apart from hook hints.
- `/brain inbox` explains `[dead-end]` and `[dead-end-remove]` candidates, and Claude offers to note a dead end when you drop an approach.
- The cue no longer ends the last session's line with a colon when that session has no summary.

## 0.8.0
- **Dead ends.** A new `dead-ends.md` keeps approaches that were tried and dropped, with the reason (`- 2026-12-16 (api) poll the status endpoint every second | why: rate-limited after 60 calls`). The cue at session start shows the latest two for the project, and a command or prompt that names most of what was tried adds one line before you try it again, once per session. Sleep proposes new ones as `[dead-end]` candidates, only for something a session tried or relied on and then dropped, at most three per session, and drops any already listed or close to one you rejected; accepting one adds the line, and `candidates tidy` flags those already listed. `hippo deadends list|add|match|check` manages the file, `lint` scans it for secrets and instruction-like text (a line with either is never shown), and `hippo metrics` counts how often one was shown. Off with `"deadEnds": { "enabled": false }`.

## 0.7.1
- `hippo metrics` measures long sessions: how many of your last 20 sessions are longer than what sleep reads (`sleep.inputChars`), how much of each is left out, and how many of your messages and error-like lines were in that part. No model calls. `hippo sleep --dry-run` shows the share left out for each session.
- New [ROADMAP.md](ROADMAP.md): five ideas from how the brain remembers and forgets, tested against a real vault, with when each would pay off. None is built yet.

## 0.7.0
Five additions, each checked against published work and a replay of one real vault's review history.
- **Read guard.** Claude Code 2.1.317 stopped answering a repeated read of an unchanged file with a short note, so the whole file loads again. A new PreToolUse hook on Read hashes the file and stops the second read of the same content in the same session (or subagent) once, with a short reason. Reading it again goes through, and compaction or `/clear` resets it. `readGuard.enabled: false` turns it off; `hippo metrics` shows the reads stopped and the tokens saved. It is the only hook that can stop a tool call.
- **Duplicates handled the Mem0 way.** Sleep now sees the open loops of the session's project and the closest candidates you rejected, and proposes a `loop-update` (reworded, or done) instead of a new loop. Accepting one edits that line of `open-loops.md`. Anything close to an earlier rejection is dropped before it reaches the inbox.
- **`hippo candidates tidy`.** Groups the pending queue into likely duplicates and items already covered by an open loop, a page or an earlier rejection, and prints the reject command for them. No model calls.
- **Lesson score.** A lesson whose mistake happens again counts as *broken* (it used to count as confirmed); after two breaks sleep proposes a trigger command for it. A lesson a session shows to be wrong loses a point, and at 0 sleep proposes archiving it. Both arrive as candidates, and accepting one makes the edit.
- **Procedures.** A new `procedure` page type for the steps of a task done before. Sleep proposes one when a session repeated a task, and links a matching repo doc (such as `DEPLOY.md`) instead of copying it. `hippo metrics` names the procedures opened often enough to be worth a skill; `/brain` makes that skill only on your yes, as a pointer to the page.

## 0.6.6
- `hippo init` on a folder that already has a wiki (for example to bring an existing vault up to date) no longer adds the template's sample pages. They were not in that wiki's index, so lint and the pre-commit check failed. It still adds the missing structure, such as `known-errors.md` and the pre-commit hook.

## 0.6.5
- `hippo candidates undo` now also finds an auto-accepted known error whose text was cleaned when it was written (an email or a secret in the message is replaced before the line is saved, so the line did not match the original text).

## 0.6.4
Fixes from a third review.
- **`hippo conflicts` follows Spanish and Portuguese word order.** "El timeout de la API es de 45 segundos" is the timeout, as "the API timeout" is, and the same goes for "the limit for the API". A version is tied to what it versions ("node version"), so a page with Node 20 and Python 3.12 is never compared across the two, and 20 agrees with 20.11. "Postgres 16" is read as a Postgres version (it was missed before). Plans ("upgrade to", "next week", "vamos a") are skipped like history, and servers ("servidores") and release dates ("lanzado el") are compared.
- Commands that need a vault now say "No vault at ...: run hippo init first" instead of printing empty results, and a search no longer creates the vault folder to log itself.
- `hippo lint` tells you how to finish an auto-accepted draft lesson (link it from a related page, or undo it) instead of calling it an orphan, and `/brain inbox` lists auto-accepted lessons in the same review.
- `hippo pack export` with no lessons writes no file. `hippo candidates show` exits with an error for an unknown id, `hippo sleep` with no mode exits 2, and `--max` below 1 is ignored.
- Undoing an auto-accepted known error says so when its line was already removed by hand.
- The MCP server answers a line that is not JSON with a parse error and an empty page name with a hint.

## 0.6.3
- `hippo candidates undo` on an auto-accepted known error now works even after the inbox file it came from was cleaned up: the error is kept in the decision log.

## 0.6.2
Fixes from a review of 0.6.0 and 0.6.1.
- `hippo conflicts` read "1.000 usuarios" as 1 instead of 1,000, and did not recognise Spanish plurals in "-es" such as "versiones" or "conexiones". Both are fixed.
- Auto-accept thresholds that are not sensible numbers (text, a negative count, a rate under 50%) now fall back to the defaults instead of letting auto-accept start early.
- An auto-accepted lesson never takes a page name already used anywhere in the wiki, and its name is cut at a whole word.
- `hippo candidates auto` waits while sleep is running, so the two never accept the same candidate.
- `hippo metrics` shows the auto-accept state instead of the old "autonomy level" hint.
- A test runs sleep end to end with auto-accept earned and checks that the new lesson is accepted.

## 0.6.1
- **Auto-accept, opt-in and earned.** With `"review": { "autoAccept": true }` and after you have reviewed 20 candidates yourself with at least 80% accepted, sleep accepts up to 3 new lessons and known errors per run without asking: lessons as draft pages with low confidence, known errors as lines in `known-errors.md`. Corrections, open loops, page proposals, imported lessons, possible duplicates and anything from a flagged session always wait for you. The next session-start note names what it accepted, `hippo candidates undo <id>` takes one back (archived, not deleted) and counts as a rejection, so poor results switch it off by themselves. `hippo candidates auto --dry-run` shows what it would do. Off by default.

## 0.6.0
- **`hippo conflicts` reads Spanish and Portuguese notes.** Words map to the same English keys, so "el puerto es 5433" and "port 5432" are compared, and so are "espera 30 segundos" and "timeout 45s". Dates in any of the three languages and formats are compared as one date ("15 de diciembre de 2026" equals 2026-12-15), decimal commas are read ("1,5 GB" equals "1.5 GB"), prices in different currencies are never compared, and sentences about the past ("antes", "ya no", "de 14 a 16") are skipped. Other languages can be added to the word tables at the top of `src/conflicts.js`.
- **Reviewing takes one answer.** `/brain inbox` now proposes a verdict for every candidate in one list and you answer once. `hippo candidates accept` and `reject` take several ids; if any id is unknown or already decided, nothing is recorded.
- **A firmer reminder to review.** Once the oldest candidate has waited a week (`review.nudgeDays`), the session-start note asks Claude to offer that quick review once, at a natural pause. `hippo candidates list` shows how old the queue is.
- **A shorter README.** It now covers what Hippocampus does, how to install it and the five things you say to it. Everything else (every command, every setting, how it stays cheap and safe) moved to `docs/reference.md`. `hippo help` lists the commands a new user needs first.

## 0.5.1
Fixes from a review of 0.5.0.
- `hippo conflicts` is much faster on a large wiki: page names are matched with one expression built once (500 pages went from about 20 seconds to under 1).
- `hippo connect` notes when it runs from Claude Code's plugin folder, whose path changes with each plugin update, and says to run it again after an update.
- A test now runs sleep end to end with a fake model and checks that the chosen language reaches the prompt.
- A plugin-folder test used a POSIX-only path; it now works on Windows too.
- The session-end timing test allows for the time node takes to start, which made it fail now and then on a busy Windows CI machine.

## 0.5.0

- **Notes in your language.** Sleep writes episodes, lessons and proposals in the language you wrote in during the session (`"sleep": { "language": "auto" }`, the default), or in one you name, such as `"Spanish"`. Code, commands, page names and error messages stay as they are. `hippo init --language <name>` sets it for a new vault, and `hippo doctor` shows it. Only a one- or two-word language name is accepted, so the setting can never add instructions to the prompt.
- **`hippo conflicts`**, a model-free contradiction detector: it lists pages that give different values for the same fact (a version, port, price, limit, date or a number with a unit). Equal values in other units (30s and 0.5 min) are not reported, nor are sentences about a change ("was", "upgraded from"), code blocks, numbers that name things ("task 5.5") or pairs already recorded under `## Contradictions`. The lint workflow runs it before the semantic pass.
- **`hippo connect <client>`** prints how to use the vault from OpenAI Codex, Cursor, VS Code with Copilot, Gemini CLI, Claude Desktop or Claude Code without the plugin: the MCP setup with your paths filled in, and a block for the client's instructions file. It writes nothing. See `docs/other-assistants.md`.
- The MCP server sends instructions on how to use the memory when a client connects.

## 0.4.7

- The repository is now English only. The Spanish README is gone (it stays in git history), and test data and comments use English examples.
- Spanish stopwords stay in search and prompt hints, with a comment saying why, so vaults written in Spanish still search well.
- `hooks/prompt-hint.js` writes its accent range as `\u0300-\u036F` escapes instead of invisible combining characters.

## 0.4.6
Small fixes from a sixth review.
- A file problem, such as `--out` pointing at a folder or `hippo init` on a path that is a file, is reported in one line instead of a stack trace.
- `hippo constructor` (or another name built into JavaScript objects) prints the help instead of crashing.
- The MCP `memory_find` tool keeps `max` between 1 and 20, so a zero or negative value no longer hides results.

## 0.4.5
Fixes from a fifth review, mostly for Windows editors and settings typos.
- **A settings file with a typo no longer turns spending back on.** If `.hippocampus.json` does not parse (a trailing comma, say), Hippocampus used to fall back to the defaults silently, so `"sleep": { "enabled": false }` could be ignored. Now sleep and `bench --live` don't run until the file is fixed, and `hippo doctor` names the problem.
- **Files saved with a byte-order mark read normally.** Some Windows editors add one at the start of a file; lint called it hidden text and missed the page's frontmatter, the first open loop or known error was skipped, and a settings file with one did not parse.
- `scripts/install-weekly-lint.ps1` stores the vault's full path, so a relative `-Vault` works.
- The READMEs mention `hippo --version`.

## 0.4.4
Fixes from a fourth review. No new model calls.
- **The known-error reminder looks only at real failures.** Its quick "does this look like an error?" check treated any word of four letters or more starting with "e" (else, echo, every) as an error code, so it checked every command's output. Error codes such as `ENOENT` now count only in capitals.
- **`hippo bench --live` checks the daily budget before every call**, not once per question, so it can no longer go one call over the cap. Its cost line also counts calls that failed.
- **Archive and restore never overwrite a page.** If a page with the same name is already where it would go, `hippo decay` stops and says so instead of replacing it.
- **The MCP server no longer stops** when a client sends a line that is valid JSON but not a request (such as `null`).
- **`hippo recall`** finds words with or without accents (`resume` finds `résumé`), and its `--repo` search treats terms as plain text, so a term like `c++` works.
- **`hippo candidates accept|reject ... --note`** keeps only the words up to the next flag; before, it also swallowed the value of `--page`.
- Smaller fixes: a reminder of one long line is cut to its budget instead of disappearing; sleep keeps a lesson's kind to the four known kinds, so an odd answer can't hide a candidate from the review list; the map no longer calls a link to an archived page broken (lint already accepted it); `hippo decay` no longer reports a page with no dates as unused for 9999 days; `hippo doctor` checks the vault path of a Windows `--shell-form` install; `hippo init` keeps a git hooks folder you already set; `hippo errors match` with nothing to read prints its usage instead of waiting; `hippo scan` on a missing folder says so; `~name` is no longer read as your home folder.
- New: `hippo --version`.

## 0.4.3
Small fixes from a third review.
- **`hippo bench --live` and sleep no longer overwrite each other's spend.** Bench takes the same lock as sleep (and says so if sleep is running), and also stops at the daily run cap, not only the dollar cap.
- **Restoring a page with no `type:`** puts it back in `wiki/concepts/` instead of a made-up folder, and page names with special characters no longer break the index update.
- New vaults ignore `*.tmp` files (a temp file can be left behind if a reminder write is interrupted). Existing vaults can add `*.tmp` to their `.gitignore`.
- Docs: `SECURITY.md` names `hippo bench --live` as the other way Hippocampus reaches a model, and the README lists `hippo cue`.

## 0.4.2
Fixes from a second review of 0.4.1.
- **Windows paths in inline lists work again.** 0.4.1 removed every backslash inside quotes, so `triggers: ["C:\proj\app"]` never matched. Now only `\"` and `\\` are unescaped.
- **A value may start with `--`.** `hippo errors add "..." --fix "--force fixed it"` keeps its fix; only a bare word such as `--vault` counts as the next flag.
- **Windows with an npm install:** sleep and bench start Claude's own program (the `claude.exe` that npm installs, or `cli.js` in older versions) instead of going through the shell, so a run that times out is really stopped. Without it, the shell route is kept and also tries to stop the process tree.
- The Spanish README says where sleep looks for `claude`.

## 0.4.1
Fixes and small improvements from a full review. No new model calls.
- **Sleep never spends without counting it.** Every model call now counts toward the daily caps as soon as it returns, including calls that failed, timed out or answered with something unreadable (when claude reports no cost, the whole run budget is assumed). A session that fails twice is not retried until it grows, or until you pass `--force`. Before, such a session could be retried at every session start without counting toward the cap. `hippo bench --live` counts failed calls the same way.
- **Windows with an npm install of Claude Code.** Sleep and bench now quote arguments when they start `claude.cmd` through the shell, so `--tools ""` is no longer lost; they also look in npm's global folder. An explicit `CLAUDE_BIN` is always used as given.
- **`hippo doctor` checks the same claude that sleep runs**, started the same way, and shows its path.
- **Known errors are checked for secrets and instructions.** `hippo lint` scans `known-errors.md`, and a line that looks like a secret or an instruction is never shown to Claude (`hippo errors check` lists it).
- **MCP:** new `memory_known_errors` tool, and `memory_open_loops` takes an optional `context` to show which triggered reminders apply.
- Smaller fixes: an imported or proposed line that starts with `###` can no longer fake a candidate header; the once-per-session reminder file is written atomically; uninstall only removes hooks that run our own scripts (not any hook mentioning the word "hippocampus"); `--max` or `--vault` with no value no longer swallows the next flag; inline lists such as `triggers: ["a, b", c]` keep commas inside quotes; the edit reminder also fires before `NotebookEdit`.
- CI tests Node 20 and 22 on Linux, Windows and macOS, plus Node 18 on Linux.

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
