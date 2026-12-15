---
title: How this vault works
type: concept
status: verified
confidence: high
created: {{TODAY}}
updated: {{TODAY}}
sources: ["https://github.com/Jcmouy/hippocampus"]
tags: [meta, memory]
aliases: [vault, memory model]
tldr: The vault separates raw sources, a curated wiki, session episodes and open loops, and only a tiny cue is loaded automatically.
---

An example page; keep it, edit it or archive it. It shows the page format the lint expects.

## Memory types
| Type | Where | How it is used |
|---|---|---|
| Working | the context window | `/compact` keeps decisions and loops (PreCompact hook) |
| Episodic | `episodes/` and Claude Code transcripts | `hippo recall` |
| Semantic | `wiki/` | `hippo find`, `/brain query` |
| Procedural | CLAUDE.md, skills, hooks | changed only with the user's approval |
| Prospective | `open-loops.md` | shown at session start |

Learning happens in "sleep": after a session, a small model summarizes it into an episode and proposes candidates into a quarantine. The user promotes what is worth keeping. See [[lesson-verify-memory-before-asserting]]. Facts that must never silently disappear are protected by [[golden-questions]].

## Counter-arguments & gaps
- Automatic summaries can be wrong; that is why they stay `unreviewed` and quarantined.
- Keyword search misses synonyms; add `aliases` to pages, or a semantic search engine once the wiki is large.
