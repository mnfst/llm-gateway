---
'manifest': patch
---

Bedrock discovery now lists the `us.` and `global.` Runtime inference profiles of Amazon Ergo 1.0. Chat Completions and Anthropic Messages requests to them stay on Runtime Chat Completions, function tools included, and Manifest never sends them `reasoning_effort: "none"`, which Ergo rejects. On Bedrock Runtime models that reject `none`, a Chat Completions caller's `reasoning_effort: "none"` is now dropped so the model uses its default effort.
