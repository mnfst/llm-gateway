---
'manifest': patch
---

Rewrite `max_tokens` to `max_completion_tokens` for GPT-6 and later models on OpenAI and Copilot, as already done for o-series and GPT-5, and drop `max_tokens` when a request for these models sends both
