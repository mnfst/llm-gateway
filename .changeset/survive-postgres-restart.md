---
"manifest": patch
---

Keep the gateway running when Postgres restarts. It used to exit when its sign-in connections were closed, and now it reconnects on its own.
