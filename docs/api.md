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
| `await memory.sleep({ transcript, modelCommand })` | learns from one session, asking the model through `modelCommand` |

Reads answer at once. Anything that changes the vault runs Hippocampus's own command, the same path Claude Code uses,
so locks, logs and rules stay in one place. `applied` says whether accepting a candidate makes its own edit; anything
else that is not a lesson (a page proposal, a correction) needs a page drafted with the person, as `/brain inbox` does.
Show `flagged`, `outside` and `imported` candidates with a warning: they may carry someone else's words.

## The model command

`HIPPO_MODEL_CMD` (or `modelCommand` in the API) names a program. Sleep (and `hippo bench`) runs it once per session:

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

## What is still Claude Code's

- **The hooks** (`hooks/`) speak Claude Code's hook format: the start note, the prompt hint, the reminders before a
  command or an edit (lessons, dead ends, `@when` loops), the fix of a known error after a failed command, the read
  guard and the compaction note. An app gets the start note through the API; the rest is the next step, as calls that
  take neutral tool kinds (a command, an edit, a plan) so a Codex or Gemini CLI adapter is a small file.
- **The transcript format** is Claude Code's. A neutral format, with Claude Code's as one reader, is the step after.
- **The MCP server** (`hippo mcp`) already works with any MCP client.
