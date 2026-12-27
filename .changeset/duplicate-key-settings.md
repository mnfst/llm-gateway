---
'manifest': patch
---

Duplicating a key now copies its custom tiers with their model parameters, and its recording and Autofix choices. Before, requests carrying a custom tier's header went to the default model on the copy, and a key with recording or Autofix turned off gave a copy with the default setting.
