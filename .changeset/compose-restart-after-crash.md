---
'manifest': patch
---

The bundled Docker Compose file now restarts the gateway and its database after a crash or a host reboot. They stay stopped when you stop them yourself. Existing installs keep their old file: add `restart: unless-stopped` to both services, then run `docker compose up -d`.
