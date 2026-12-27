---
'manifest': patch
---

`mnfst agent configure --connection <name>` now pins the fallback models to that connection too, not only the first model. Before, a fallback had no connection and ran on the provider's first key.
