---
'manifest': patch
---

Streaming answers use about half the CPU in the gateway: events that carry no token usage are no longer parsed again to look for it.
