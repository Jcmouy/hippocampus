# Command map

What starts each `hippo` command in Hippocampus 0.10.60, and how the commands feed each other. 19 commands run on their own at some point; 10 run only by hand. Steps that change your memory (apply, accept, archive) always wait for your yes, even when the command that proposes them runs on its own.

```mermaid
flowchart TB
  subgraph START["At session start (SessionStart hook)"]
    cue
    catchup["sleep --catchup"]
    backup["backup (once a day)"]
    weekly["weekly (once a week)"]
    doctor["doctor (after an update)"]
  end
  subgraph WEEK["Inside the weekly check (run by weekly in the background)"]
    batch
    tidy["candidates tidy"]
    decay
    split
    lint["lint --report"]
    conflicts
    archive["loop archive"]
    proven["words --proven"]
    bench
  end
  subgraph WORK["While you work (hooks on your messages and Claude's commands)"]
    find
    errors
    deadends
    loopr["loop (reminders)"]
    words
    readguard["no repeated reads"]
  end
  subgraph END["At session end (SessionEnd hook)"]
    sleep
    workmap
    calendar
  end
  subgraph YES["Waits for your yes"]
    accept["candidates accept / reject"]
    bapply["batch --apply / --undo"]
    dapply["decay --apply / --restore"]
    sapply["split --apply"]
    ladd["loop add / close / drop"]
    eadd["errors add"]
    dadd["deadends add"]
  end
  subgraph HAND["By hand only (you, Claude when asked, or another assistant)"]
    recall
    metrics
    scan
    pack
    map
    mcp
    connect
    init
    install
    uninstall
    live["bench --live"]
  end
  weekly -- runs all 9 --> WEEK
  sleep -- proposes --> YES
  catchup -- proposes --> YES
  catchup --> backup
  sleep -- counts the session --> workmap
  sleep -- dated to-dos --> calendar
  batch -- leaves ready --> bapply
  init --> doctor
  install --> doctor
  accept -- checks the page --> lint
  accept -- checks the page --> conflicts
```

| Command | Started by | What it does |
|---|---|---|
| `cue` | Session start | Builds the short note Claude reads first: to-dos, reminders, candidates and warnings. |
| `sleep` | Session end; at start, any session left unprocessed | Consolidates each session: writes an episode, notes what you asked for, and proposes lessons, to-dos, known errors, dead ends and, when a task comes back, a procedure. |
| `weekly` | Session start, once a week | Runs nine commands in the background and gathers what they find in one list with Start here, including the offer to make a much-used procedure a skill. |
| `batch` | Weekly check | Gathers routine to-do fixes for one yes, with undo. |
| `candidates` | Weekly check (tidy); sleep adds proposals | Queue of what was learned, to accept or reject one by one. |
| `decay` | Weekly check | Pages to re-check or archive, old to-dos, forgotten stashes and branches. |
| `split` | Weekly check and the start note (plan only) | Proposes how to split a long page. |
| `lint` | Weekly check; when a candidate is accepted | Checks the vault's structure and safety: broken links, format, secrets, hidden text. |
| `conflicts` | Weekly check; when a candidate is accepted | Finds pages that give different values for the same fact. |
| `loop` | Your messages and commands (reminders), a commit, and `archive` in the weekly check | Your to-dos and reminders. |
| `workmap` | Each sleep run; the start note in that folder | Gives what keeps coming back across sessions a page of its own; `hippo workmap` lists it. |
| `calendar` | Each sleep run | Keeps `calendar.ics` with the dated to-dos. |
| `backup` | The session-start catch-up, once a day, once there is enough to lose | Copies the notes; `--now` by hand. |
| `words` | Your messages and reads; `--proven` in the weekly check | Search words learned from your messages. |
| `bench` | Weekly check | Measures, for free, what the test questions cost in tokens (`--live` costs money and stays manual); `--key` points a question at another page, on your yes. |
| `find` | Your messages and commands (hints); Claude when asked | Searches the wiki and past sessions, in English or Spanish. |
| `errors` | Before and after each of Claude's commands | Known errors and their fix: warns before one repeats. |
| `deadends` | Your messages, commands and plans; the start note | Approaches already tried that did not hold. |
| `recall` | Claude when asked (skill or MCP) | Searches past sessions by project or repo. |
| `doctor` | End of `init` and `install`; at session start, in the background, after Hippocampus updates | Checks the installation, including old lines in a CLAUDE.md and hooks that failed in the last 7 days; after an update, the next start names what failed, once. |
| `metrics` | By hand | The system's health; `--unused` lists what did nothing in 30 days. |
| `scan` | By hand | Looks for secrets and hidden text in any folder. |
| `pack` | By hand | Exports or imports lessons as a clean file. |
| `map` | By hand | Draws a visual map of the wiki. |
| `mcp` | Started by the other assistant | Read-only server for Codex, Cursor and others. |
| `connect` | By hand, once per assistant | Prints how to connect your memory to another assistant. |
| `init` | By hand, once | Creates the vault from the template, overwriting nothing. |
| `install` | By hand, once | Adds hooks and skills without the plugin. |
| `uninstall` | By hand | Removes the hooks; the vault is untouched. |

Every command and option is in the [reference](reference.md).
