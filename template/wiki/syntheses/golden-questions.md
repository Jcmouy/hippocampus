---
title: Golden questions
type: synthesis
status: verified
confidence: high
created: {{TODAY}}
updated: {{TODAY}}
sources: ["[[how-this-vault-works]]"]
tags: [meta, testing]
tldr: Questions with expected keywords that the lint re-checks to catch knowledge regressions.
---

`hippo lint` checks that each page still contains its expected keywords, so an edit that drops a key fact fails loudly. Add a question whenever a fact matters enough that losing it would hurt. Format (one per line):

- Q: Where are session summaries stored? | page: how-this-vault-works | expect: episodes/
- Q: What should happen before asserting a remembered fact? | page: lesson-verify-memory-before-asserting | expect: current state
