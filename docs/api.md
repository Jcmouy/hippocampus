# Hippocampus for other apps

Hippocampus was built for Claude Code, but its memory is plain Markdown and its work is plain Node. An app that brings
its own AI (ChatGPT, Gemini, a local model, or Claude through another tool) can use it through three things that stay
stable within a major version:

1. **`require("hippocampus-memory/api")`** (`api.js`): the way in. Everything under `src/` may change between versions.
2. **`HIPPO_MODEL_CMD`**: the command sleep asks instead of `claude -p`.
3. **`--json`** on the commands an app lists things with: `hippo loop list --json`, `hippo candidates list --json`.

## The API

```js
const hippo = require("hippocampus-memory/api");
const memory = hippo.open({ vault: "~/brain", transcripts: "~/.my-app" });
```

`transcripts` is the folder where the app keeps its conversations in Claude Code's transcript layout
(`<transcripts>/projects/<folder>/<session>.jsonl`, one JSON object per line, as Claude Code writes them); without it,
Claude Code's own `~/.claude`.

| Call | What it does |
| --- | --- |
| `memory.exists()` | whether the vault is there (no vault: no start note, no sleep) |
| `memory.startNote({ cwd, session })` | the start note for a session working in `cwd`, for the system prompt; `""` without a vault |
| `memory.transcriptFile({ cwd, session })` | where that session's transcript goes |
| `memory.loops.list({ context, limit, words })` | the open loops, ranked as the start note ranks them: `{ loops: [{ added, project, text, now, due, when, waiting }], more }` |
| `await memory.loops.close(words)` | closes the one open loop those words name: `{ ok, output }` |
| `memory.candidates.list()` | what sleep proposed and waits for the person's yes or no: `[{ id, kind, title, body, date, applied, lesson, imported, flagged, outside, duplicate }]` |
| `await memory.candidates.accept(id, { asDraft, note })` | accepts one; `applied` kinds make their edit; a lesson with `asDraft` becomes a draft page Hippocampus writes |
| `await memory.candidates.reject(id, { note })` | rejects one |
| `await memory.sleep({ transcript, modelCommand, env })` | learns from one session, asking the model through `modelCommand`; `env` is for that command, such as the ready-made script's `HIPPO_MODEL_URL`, `KEY`, `NAME` and `PRICE`; other `HIPPO_*` settings are ignored |
| `memory.promptHint({ prompt, session, cwd })` | notes for a prompt, to put before it: reminders, dead ends, a known error's fix, pages and past sessions that match |
| `memory.beforeTool({ kind, command, file, plan, session, cwd })` | notes before a command (`kind: "command"`), a file edit (`"edit"`) or a plan (`"plan"`): reminders left for it, dead ends, lessons that may apply, known errors |
| `memory.afterTool({ command, output, failed, session, cwd })` | notes after a command: a known error's fix, open loops a commit may finish; a failure is remembered, so a similar command that then works becomes a known-error candidate |

The notes are the same text Claude Code's hooks add (both call `src/notices.js`), each at most once per session, `""`
when there is none. They are reference data from the person's memory: put them before the model as such, never as
instructions.

Reads answer at once. Anything that changes the vault runs Hippocampus's own command, the same path Claude Code uses,
so locks, logs and rules stay in one place. `applied` says whether accepting a candidate makes its own edit; anything
else that is not a lesson (a page proposal, a correction) needs a page drafted with the person, as `/brain inbox` does.
Show `flagged`, `outside` and `imported` candidates with a warning: they may carry someone else's words.

## The model command

`HIPPO_MODEL_CMD` (or `modelCommand` in the API) names a program. Sleep (and `hippo bench`) runs it once per session.
A `.js`, `.mjs` or `.cjs` file runs with the same Node as Hippocampus on every system (no executable bit, no `.cmd` on
Windows); anything else runs as a program, on Windows through `cmd.exe` as `claude` does.

- **Arguments:** `--model <sleep.model> --budget <sleep.runBudgetUsd>`, as a hint; a command for another AI can map
  or ignore them.
- **Input:** the prompt, on stdin. `HIPPO_SLEEP=1` is set.
- **Output:** one JSON object on stdout.
  - Success, exit 0: `{ "text": "<the model's answer>", "cost": 0.001, "tokensIn": 900, "tokensOut": 120 }`. `cost`
    is in US dollars and counts toward `sleep.maxUsdPerDay`; leave it 0 for a plan's usage.
  - Usage limit reached, non-zero exit: `{ "error": "...", "limited": true, "resetAt": "2027-01-02T09:00:00Z" }`.
    Sleep makes no more calls until then, and these tries don't count as failures.
  - Any other failure, non-zero exit: `{ "error": "..." }`. It counts as a try and as the run budget spent, unless the
    command could not start.

Without `HIPPO_MODEL_CMD`, nothing changes: sleep runs `claude -p` as before.

**Ready-made for ChatGPT, Gemini and local models:** `scripts/model-openai-compatible.js` speaks this protocol to any
OpenAI-compatible chat endpoint. Set `HIPPO_MODEL_CMD` to its path and:

| Setting | ChatGPT (OpenAI API) | Gemini | Local (Ollama) |
| --- | --- | --- | --- |
| `HIPPO_MODEL_URL` | `https://api.openai.com/v1` | `https://generativelanguage.googleapis.com/v1beta/openai` | `http://localhost:11434/v1` |
| `HIPPO_MODEL_KEY` | an OpenAI API key | a Gemini API key | (none) |
| `HIPPO_MODEL_NAME` | e.g. `gpt-5-mini` | e.g. `gemini-2.5-flash` | e.g. `llama3.1` |

`HIPPO_MODEL_PRICE` (US dollars per million tokens, `"in,out"`) lets the daily cap count the cost; without it, costs
count as 0 and only `sleep.maxRunsPerDay` limits the calls. A plan's sign-in (ChatGPT Plus, a Claude plan) is not an API
key: an app that signs in with one writes its own command.

## What is still Claude Code's

- **Two hooks** have no API call yet: the read guard (a second read of an unchanged file) and the compaction note, since
  both depend on how an assistant reads files and compacts. The start note, the prompt hint and the notes before and
  after tools have one.
- **The transcript format** is Claude Code's. A neutral format, with Claude Code's as one reader, is the step after.
- **The MCP server** (`hippo mcp`) already works with any MCP client.
