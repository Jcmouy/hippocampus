# Hippocampus

**A long-term memory for Claude Code. It learns from your sessions, keeps everything as plain Markdown files you own, and adds only a few hundred tokens to each session.**

[Full reference](docs/reference.md) · [Design and research](docs/design.md) · [Roadmap](ROADMAP.md) · [Other assistants](docs/other-assistants.md) · [Other apps and models](docs/api.md) · [Command map](docs/command-map.md)

Claude starts every session with a blank slate. With Hippocampus:
- **It remembers.** When a session ends, a small model writes a short summary of it, and proposes lessons, to-dos and fixes to your notes. Past sessions are searchable right away.
- **It reminds you.** Each session starts with a short note: your open to-dos (those with a due date first, repeating ones back after you close them, and now and then an old one you forgot) and what happened last time in this project. A to-do that waits on someone, or on another to-do, stays out of the way until it can move, and is named when it can. A lesson shows up before a command that repeats an old mistake, a known error brings back the fix that worked, and an approach you already tried and dropped is named before you try it again, also when it is only in a plan. When a commit seems to finish a to-do, Claude asks whether to close it, also for commits you made by hand or merged on GitHub since the last session. Ask what to do next, or for something quick, and it picks one to-do and says why.
- **It adapts by itself.** With nothing to set up, what keeps coming back (a client, a project, a case) gets a page of its own, each session's learning fits the kind of work it was, dated to-dos land in a calendar file, start-note lines nobody acts on get quieter, and a daily copy of the notes starts once there is enough to lose.
- **You stay in charge.** What it proposes waits for your OK. Reviewing takes one short exchange: Claude suggests a verdict for each item and you answer once. It learns from your answers (it proposes less of what you usually turn down), marks what rests on a web page or another tool, and lets proposals you never got to expire after 30 days.

## Install
You need [Claude Code](https://code.claude.com) and Node.js 22 or newer, on Windows, macOS or Linux. Inside Claude Code:
```
/plugin install hippocampus --marketplace Jcmouy/hippocampus
```
Restart Claude Code and say "set up my memory vault". Your notes go in `~/brain` (a separate folder; keep it in a private git repository).

On Windows, a guided installer does all of it, Node.js, Git and Claude Code included. It asks the notes language, the name Claude should call you, a line on your work, the folder, and whether to add a desktop icon and Open Claude here to folders, shows the plan, and starts only on your yes. Paste this into PowerShell:
```
irm https://raw.githubusercontent.com/Jcmouy/hippocampus/main/scripts/install-windows.ps1 | iex
```
On a Mac, the same guided installer installs what is missing (Apple's command line tools for Git, Node.js with no administrator password, Claude Code, Obsidian) and puts a Claude icon on the desktop: double-click it, or drop a client's folder on it to work there. Paste this into Terminal:
```
curl -fsSL https://raw.githubusercontent.com/Jcmouy/hippocampus/main/scripts/install-mac.sh | bash
```
Other ways to install: [reference](docs/reference.md#install-options).

## Use it
Talk to Claude as usual. When you want the memory directly:
- `/brain what did we decide about the API?` asks your notes.
- `/brain recall the login bug` searches past sessions.
- `/brain ingest https://example.org/article` saves a source.
- `/brain inbox` reviews what it learned and the notes you left in `inbox.md` (about two minutes, about once a week).
- `/brain lint` checks the notes for broken links, secrets and contradictions.

With the plugin the skill is called `/hippocampus:brain`. Notes are written in the language you talk to Claude in.

## Cost and safety, in short
- **Cheap:** the session-start note is capped at a few hundred tokens, search is free, Claude is stopped from reading the same unchanged file twice, and learning runs once per session on the smallest model with a daily spending cap ($0.50 by default).
- **Safe:** nothing learned is loaded or promoted without your OK (unless you turn on auto-accept, which waits until you have trusted 80% of 20 reviews and can be undone); text between `<private>` and `</private>` is never sent to the model or saved in your notes; secrets are removed before any model sees a session; nothing is ever deleted, only archived with an undo.

Details on both, every command and every setting: [docs/reference.md](docs/reference.md). Run `hippo help` for the command list.

## Credits
The notes layer follows Andrej Karpathy's [LLM Wiki pattern](https://gist.github.com/karpathy/442a6bf555914893e9891c11519de94f). Sleep, recall, reminders, forgetting and the safety model are this project's additions.

## License
[MIT](LICENSE)
