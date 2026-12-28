---
'manifest': patch
---

Claude Code and other clients that stream from `/v1/messages` or `/v1/responses` now show Manifest's own errors, such as an expired key or a missing subscription. They used to see an empty or malformed reply.
