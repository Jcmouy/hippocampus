#!/usr/bin/env node
// A model command for sleep (HIPPO_MODEL_CMD, see docs/api.md) that asks any OpenAI-compatible chat endpoint: OpenAI
// itself, Google's Gemini (its OpenAI-compatible endpoint), or a local model (Ollama, LM Studio, llama.cpp's server).
// No dependencies. Settings, from the environment:
//   HIPPO_MODEL_URL    the endpoint's base, e.g. https://api.openai.com/v1,
//                      https://generativelanguage.googleapis.com/v1beta/openai, http://localhost:11434/v1
//   HIPPO_MODEL_KEY    its API key (none for a local model)
//   HIPPO_MODEL_NAME   the model, e.g. gpt-5-mini, gemini-2.5-flash, llama3.1; else sleep.model, if it isn't a Claude name
//   HIPPO_MODEL_PRICE  optional, US dollars per million tokens as "in,out" (e.g. "0.25,2"), so the daily cap counts
// The key goes only to HIPPO_MODEL_URL, which must be https unless it is this computer.
"use strict";

function print(out, code = 0) {
  process.stdout.write(JSON.stringify(out));
  process.exitCode = code;
}

async function main() {
  const arg = (name) => { const i = process.argv.indexOf(name); return i > -1 ? process.argv[i + 1] : undefined; };
  const base = String(process.env.HIPPO_MODEL_URL || "").replace(/\/+$/, "");
  if (!/^https:\/\//.test(base) && !/^http:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?(\/|$)/.test(base)) return print({ error: "HIPPO_MODEL_URL must be an https address, or http on this computer" }, 2);
  const model = process.env.HIPPO_MODEL_NAME || arg("--model") || "";
  // sleep.model's default is a Claude name, which no other provider knows. cost 0: nothing was asked.
  if (/^(haiku|sonnet|opus)?$/i.test(model)) return print({ error: "set HIPPO_MODEL_NAME to your provider's model, e.g. gpt-5-mini, gemini-2.5-flash or llama3.1", cost: 0 }, 2);
  let prompt = "";
  for await (const chunk of process.stdin) prompt += chunk;
  let res;
  try {
    res = await fetch(`${base}/chat/completions`, {
      method: "POST",
      headers: { "content-type": "application/json", ...(process.env.HIPPO_MODEL_KEY ? { authorization: `Bearer ${process.env.HIPPO_MODEL_KEY}` } : {}) },
      body: JSON.stringify({ model, messages: [{ role: "user", content: prompt }] }),
      signal: AbortSignal.timeout(140000),
    });
  } catch (e) {
    return print({ error: `no answer from ${new URL(base).host}: ${String(/** @type {Error} */ (e).message).slice(0, 160)}` }, 1);
  }
  const body = await res.json().catch(() => ({}));
  const said = String((body.error && (body.error.message || body.error)) || "").slice(0, 300);
  if (res.status === 429) {
    const wait = Number(res.headers.get("retry-after"));
    return print({ error: said || "rate limit", limited: true, ...(Number.isFinite(wait) && wait > 0 ? { resetAt: new Date(Date.now() + wait * 1000).toISOString() } : {}) }, 1);
  }
  const text = body.choices && body.choices[0] && body.choices[0].message && body.choices[0].message.content;
  if (!res.ok || typeof text !== "string") return print({ error: said || `the endpoint answered ${res.status}` }, 1);
  const u = body.usage || {}, tokensIn = +u.prompt_tokens || 0, tokensOut = +u.completion_tokens || 0;
  const [pin, pout] = String(process.env.HIPPO_MODEL_PRICE || "").split(",").map(Number);
  const cost = Number.isFinite(pin) && Number.isFinite(pout) ? (tokensIn * pin + tokensOut * pout) / 1e6 : 0;
  print({ text, cost, tokensIn, tokensOut });
}

main().catch((e) => print({ error: String(e && e.message || e).slice(0, 200) }, 1));
