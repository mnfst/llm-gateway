---
'manifest': patch
---

Run the fallback chain when a provider answers a Chat Completions request with HTTP 200 but no output and no prompt tokens, or with an error inside the 200 body. A deliberate empty reply still passes through.
