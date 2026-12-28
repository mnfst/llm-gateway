---
'manifest': patch
---

Claude no longer refuses three kinds of requests: an empty system message, tools loaded on demand (`defer_loading`), and a thinking budget above 4096 tokens sent without `max_tokens`.
