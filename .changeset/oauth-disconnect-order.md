---
'manifest': patch
---

Disconnecting an OpenAI, Gemini or xAI subscription that a route still uses is refused without signing it out. Before, the tokens were revoked first, so the subscription stayed listed but its requests started to fail.
