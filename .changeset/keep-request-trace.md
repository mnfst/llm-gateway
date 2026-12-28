---
'manifest': patch
---

Failed, cancelled and fallback requests keep their session, trace, caller and headers in the request details. They were erased when the outcome was saved. A request without a session no longer shows one named "default".
