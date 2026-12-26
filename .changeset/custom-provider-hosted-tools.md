---
'manifest': patch
---

Responses requests with a hosted tool such as `web_search` now reach an OpenAI-compatible custom provider on its own `/v1/responses`, so the tool is no longer dropped by the Chat Completions translation.
