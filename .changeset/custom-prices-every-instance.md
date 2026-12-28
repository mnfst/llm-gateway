---
'manifest': patch
---

When Manifest runs on several instances, a custom provider's prices now apply on all of them right away. Before, requests served by the other instances could be recorded without a cost, or at the old price, until the next daily reload.
