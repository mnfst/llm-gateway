---
'manifest': patch
---

The `mnfst` CLI no longer hands out an agent key that was rotated from the dashboard or another machine. It checks its stored key with the gateway and refreshes it, and warns when it cannot.
