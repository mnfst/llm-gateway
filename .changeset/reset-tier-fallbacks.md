---
'manifest': patch
---

Resetting a routing tier now removes its fallback models, as the confirmation says. Before, they stayed stored and requests kept going to them while the tier looked empty.
