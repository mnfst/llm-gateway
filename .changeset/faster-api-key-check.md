---
'manifest': patch
---

Dashboard API and `mnfst` CLI calls answer faster: an API key is hashed once every five minutes instead of on every request. Revoked and expired keys are still refused at once.
