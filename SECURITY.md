# Security

Hippocampus stores what you and Claude learn, so treat your vault like a password-free diary: **keep it in a private repository and never put secrets in it.**

- The code here contains no credentials and makes no network calls of its own. Only two things reach a model, both through your local `claude` CLI and within sleep's daily caps: the sleep job, and `hippo bench --live` when you run it. `hippo doctor` runs `claude --version`, which calls no model.
- If you find a way to make the tools load untrusted text as instructions, leak secrets from transcripts, or write outside the vault, please open a private security advisory on GitHub instead of a public issue.
- Before publishing anything derived from a vault, run `hippo scan <folder>`.
