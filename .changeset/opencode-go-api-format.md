---
'manifest': patch
---

OpenCode Go models that answer on the Responses or Messages API (GPT, Grok, Claude Haiku, Qwen, Muse) work again: the page Manifest read their API from had moved, so requests went to the wrong endpoint. Manifest now reads it from OpenCode's own model list.
