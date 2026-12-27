---
'manifest': patch
---

Refreshing models no longer signs out a subscription or brings a disconnected provider back when its connection changes during the refresh. When the provider cannot be reached, the connection keeps its model list, fine-tuned models included, and the refresh is reported as failed.
