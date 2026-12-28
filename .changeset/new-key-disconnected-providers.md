---
'manifest': patch
---

A new key no longer gets access to disconnected provider connections. Before, reconnecting one of them for another key also made it usable by the new key.
