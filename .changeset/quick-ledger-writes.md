---
'manifest': patch
---

Lower the CPU cost of each proxied request: the request and attempt rows are written with statements built once, and the model catalog lookups made on every request use an index.
