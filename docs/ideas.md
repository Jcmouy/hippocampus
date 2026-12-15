# Ideas not built (yet)

Each of these was considered and left out to keep the core small. They are listed roughly by value.

1. **Hybrid search for big vaults.** BM25 is built in since 0.2.0. Past ~100 sources or an index over 8,000 tokens, add embeddings with a local engine (for example [QMD](https://github.com/tobi/qmd)) behind `hippo find`, keeping the same output format.
2. **Spaced re-verification.** Schedule fast-moving pages (`valid_until`) for re-checks with growing intervals, and raise or lower `confidence` from the result, instead of a single expiry date.
3. **Access-weighted decay for all pages.** Since 0.3.0 lessons are reinforced by sessions that confirm them and archived when none do. The same could apply to every page, using the retrieval log, rather than fixed day thresholds.
4. **Autonomy level 2.** Once the acceptance rate earns it, let sleep draft accepted-kind pages on a git branch for review as a pull request.
5. **Contradiction detector.** A cheap pass that flags pages making opposite claims about the same entity (same tags, conflicting numbers or dates) for the semantic lint.
6. **Importers.** Turn a ChatGPT or claude.ai export, or an existing Obsidian vault, into raw sources plus suggested pages.
7. **Team vaults.** A shared wiki with CODEOWNERS on instruction files and per-person episodes, keeping personal data out of the shared part.
8. **Dashboard.** A small HTML view of `hippo metrics --json` over time (cost per session, acceptance rate, cue size). `hippo map` (0.4.0) already draws the wiki's structure; metrics over time would be the next layer.
9. **Multi-machine sync.** Document a private git remote plus a pull on SessionStart and a reminder to push.
10. **Other agents.** The vault is plain Markdown and the MCP server is client-agnostic, so the same memory could serve other MCP-capable assistants.
