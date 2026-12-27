---
'manifest': patch
---

When the database cannot be reached, requests with a valid key get HTTP 503 with a "try again shortly" message. Before, they were told the key might have been rotated or deleted, and streaming requests got that text as a normal HTTP 200 answer.
