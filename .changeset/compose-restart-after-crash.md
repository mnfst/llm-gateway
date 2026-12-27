---
'manifest': patch
---

The bundled Docker Compose file now restarts the gateway and its database after a crash or a host reboot. They stay stopped when you stop them yourself.
