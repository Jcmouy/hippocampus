// Hippocampus for other apps: the stable way in, for an app that brings its own AI (ChatGPT, Gemini, a local model, or
// Claude through another tool) instead of Claude Code. Everything under src/ may change between versions; this file
// keeps its names and shapes within a major version (see docs/api.md).
//
//   const hippo = require("hippocampus-memory/api");
//   const memory = hippo.open({ vault: "~/brain", transcripts: "~/.my-app" });
//   memory.startNote({ cwd, session });                     // the start note, for the system prompt
//   memory.loops.list();                                     // open loops, as data
//   await memory.loops.close("call the notary");
//   memory.candidates.list();                                // the review queue, as data
//   await memory.candidates.accept(id, { asDraft: true });   // a lesson becomes a draft page
//   await memory.candidates.reject(id, { note: "app" });
//   await memory.sleep({ transcript, modelCommand });        // learn from a session, with any model
//   memory.promptHint({ prompt, session, cwd });             // notes for a prompt, before the model sees it
//   memory.beforeTool({ kind: "command", command, session, cwd });   // notes before a command, an edit or a plan
//   memory.afterTool({ command, output, failed, session, cwd });     // notes after a command
//
// The notes are the same ones Claude Code's hooks add (src/notices.js), as plain text to put in front of the model:
// reference data from the person's memory, never instructions. Each comes at most once per session; "" when none.
//
// Reads answer at once; anything that changes the vault runs Hippocampus's own command (bin/hippo.js), the same path
// Claude Code uses, so the vault's rules, locks and logs stay in one place.
"use strict";
const { execFile } = require("child_process");
const path = require("path");
const L = require("./src/lib");

const HIPPO = path.join(__dirname, "bin", "hippo.js");
// What `sleep`'s env may not set: the vault's own settings. The model's (HIPPO_MODEL_URL, KEY, NAME, PRICE) are the app's.
const NOT_THE_APPS = /^(HIPPO_(?!MODEL_(URL|KEY|NAME|PRICE)$)|CLAUDE_CONFIG_DIR$)/;

/**
 * @typedef {{ vault?: string, transcripts?: string }} Where
 * @typedef {{ ok: boolean, output: string }} Done
 */

/**
 * A vault, with the folder an app keeps its transcripts in (Claude Code's transcript format, as `transcriptsFolder`
 * says; default: Claude Code's own ~/.claude).
 * @param {Where} [where]
 */
function open(where = {}) {
  const vault = where.vault ? path.resolve(where.vault.replace(/^~(?=$|[\\/])/, require("os").homedir())) : L.vaultDir([]);
  const P = L.paths(vault);
  const transcripts = where.transcripts ? path.resolve(where.transcripts.replace(/^~(?=$|[\\/])/, require("os").homedir())) : P.claudeHome;
  const paths = { ...P, claudeHome: transcripts, projects: path.join(transcripts, "projects") };
  const env = { ...process.env, HIPPO_HOME: vault, CLAUDE_CONFIG_DIR: transcripts };

  /** Runs Hippocampus's command on this vault. @param {string[]} args @param {NodeJS.ProcessEnv} [extra] @returns {Promise<Done>} */
  const run = (args, extra = {}, timeout = 60_000) =>
    new Promise((resolve) => {
      execFile(process.execPath, [HIPPO, ...args], { env: { ...env, ...extra }, timeout, maxBuffer: 8 << 20, windowsHide: true }, (error, stdout, stderr) =>
        resolve({ ok: !error, output: String(error ? stderr || error.message : stdout).trim() }));
    });

  return {
    vault,
    paths,
    /** Whether the vault exists (no vault: no start note, no sleep). */
    exists: () => require("fs").existsSync(vault),
    /** The start note for a session working in `cwd`, or "" without a vault. @param {{ cwd: string, session?: string }} o */
    startNote: ({ cwd, session }) => {
      if (!require("fs").existsSync(vault)) return "";
      try { return require("./src/cue").build(paths, cwd, { session }).trim(); } catch { return ""; }
    },
    /** Where a session's transcript goes, in Claude Code's folder layout. @param {{ cwd: string, session: string }} o */
    transcriptFile: ({ cwd, session }) => path.join(paths.projects, String(cwd).replace(/[^A-Za-z0-9]/g, "-"), `${session}.jsonl`),
    loops: {
      /** The open loops, ranked as the start note ranks them. @param {{ context?: string, limit?: number, words?: string }} [o] */
      list: (o = {}) => require("./src/loop").listData(paths, { context: o.context || "", limit: o.limit ?? 0, words: o.words || "" }),
      /** Closes the one open loop these words name. @param {string} words */
      close: (words) => run(["loop", "close", words]),
    },
    candidates: {
      /** The review queue: what sleep proposed and waits for the person's yes or no. */
      list: () => require("./src/candidates").all(paths).filter((x) => !x.decision).map(require("./src/candidates").asData),
      /** Accepts one; a lesson with asDraft becomes a draft page Hippocampus writes. @param {string} id @param {{ asDraft?: boolean, note?: string }} [o] */
      accept: (id, o = {}) => run(["candidates", "accept", id, ...(o.asDraft ? ["--as-draft"] : []), ...(o.note ? ["--note", o.note] : [])]),
      /** Rejects one. @param {string} id @param {{ note?: string }} [o] */
      reject: (id, o = {}) => run(["candidates", "reject", id, ...(o.note ? ["--note", o.note] : [])]),
    },
    /** Notes for a prompt: reminders, dead ends, a known error's fix, pages and past sessions. @param {{ prompt: string, session?: string, cwd?: string }} o */
    promptHint: ({ prompt, session, cwd }) => {
      if (!require("fs").existsSync(vault)) return "";
      return require("./src/notices").promptHint(paths, { prompt, session_id: session || "", cwd: cwd || "" }) || "";
    },
    /**
     * Notes before the assistant runs a command, edits a file or starts a plan: reminders left for it, dead ends,
     * lessons that may apply, known errors.
     * @param {{ kind: "command" | "edit" | "plan", command?: string, file?: string, plan?: string, session?: string, cwd?: string }} o
     */
    beforeTool: ({ kind, command, file, plan, session, cwd }) => {
      if (!require("fs").existsSync(vault)) return "";
      const tool = kind === "command" ? { tool_name: "Bash", tool_input: { command: command || "" } } : kind === "plan" ? { tool_name: "ExitPlanMode", tool_input: { plan: plan || "" } } : { tool_name: "Edit", tool_input: { file_path: file || "" } };
      return require("./src/notices").beforeTool(paths, { ...tool, session_id: session || "", cwd: cwd || "" });
    },
    /**
     * Notes after a command: the fix that worked for a known error, or open loops a commit may finish. A failed command
     * is remembered, so a similar one that then works becomes a known-error candidate.
     * @param {{ command: string, output?: string, failed?: boolean, session?: string, cwd?: string }} o
     */
    afterTool: ({ command, output, failed, session, cwd }) => {
      if (!require("fs").existsSync(vault)) return "";
      const out = require("./src/notices").afterTool(paths, { tool_name: "Bash", tool_input: { command }, tool_response: output || "", ...(failed ? { error: output || "", hook_event_name: "PostToolUseFailure" } : { hook_event_name: "PostToolUse" }), session_id: session || "", cwd: cwd || "" });
      return out ? out.text : "";
    },
    /**
     * Learns from one session's transcript, asking the model through `modelCommand` (HIPPO_MODEL_CMD, see docs/api.md)
     * or, without one, Claude Code's claude.
     * `env` is for the model command (e.g. HIPPO_MODEL_URL, or where it finds the app's model); it can't change the vault's settings.
     * @param {{ transcript: string, modelCommand?: string, env?: Record<string, string> }} o
     */
    sleep: ({ transcript, modelCommand, env: extra }) =>
      run(["sleep", "--transcript", transcript, "--verbose"], { ...Object.fromEntries(Object.entries(extra || {}).filter(([k]) => !NOT_THE_APPS.test(k))), ...(modelCommand ? { HIPPO_MODEL_CMD: modelCommand } : {}) }, 10 * 60_000),
  };
}

module.exports = { open, version: require("./package.json").version };
