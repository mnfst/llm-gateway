---
'manifest': patch
---

Slow dashboard pages no longer freeze agent traffic. Dashboard queries now use at most 80% of the database pool (`DB_POOL_MAX`, unchanged) and wait their turn beyond that. The rest stays free for `/v1` (a pool of 1 has nothing to spare).
