---
'manifest': patch
---

Fix the dashboard hanging when it is open in more than six tabs over plain HTTP. Tabs now share one live-update connection in browsers with SharedWorker support.
