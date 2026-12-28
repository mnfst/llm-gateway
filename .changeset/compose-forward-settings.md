---
'manifest': patch
---

Pass every documented setting of `.env` to the container with Docker Compose. `AUTOFIX_GLOBAL_ENABLED`, `CREDITS_*`, `MANIFEST_ENCRYPTION_KEY_PREVIOUS`, `MANIFEST_MIGRATION_FORCE`, `TRUST_PROXY` and others had no effect. Existing installs need the new `docker-compose.yml` (`install.sh --upgrade`). MiniMax sign-in and login emails also work again when their optional settings are left empty.
