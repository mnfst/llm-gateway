---
'manifest': patch
---

`GET /v1/models` now gives `auto` a `context_length`: the smallest known context window among the models it can route to for the key. Concrete models carry `context_length` too when their window is known.
