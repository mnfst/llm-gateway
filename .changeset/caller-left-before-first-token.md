---
'manifest': patch
---

A caller who disconnects before the first token of a streaming answer is now recorded as cancelled, not as a provider failure, and nothing more is sent to a provider for that request.
