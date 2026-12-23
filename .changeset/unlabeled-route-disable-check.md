---
'manifest': patch
---

Disabling a provider key on a key no longer fails with a 409 when another key of that provider is still enabled there to serve the routes that name no connection, and it is now refused when the disabled key is the last one that could serve them.
