# Changelog

## 0.2.0
- **Claude Code plugin.** Install with `/plugin install hippocampus --marketplace Jcmouy/hippocampus`. Hooks and the `brain` skill come with the plugin; the vault folder is a plugin option. The manual `hippo install` still works.
- **Sleep reviews what you already know.** The closest wiki pages are checked against each session, and contradictions become `[correction]` candidates for you to verify. Pages are never edited automatically.
- **BM25 search** in `hippo find` (field-weighted, accent- and plural-tolerant, English and Spanish stopwords). No dependencies.
- **`hippo lint --fix-links`** repairs broken links that have one clearly closest page name.

## 0.1.0
- First public release.
