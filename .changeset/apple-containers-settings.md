---
'manifest': patch
---

The Apple Containers script passes every setting of `docker/.env` to Manifest, as Docker Compose does. Settings such as `MODEL_DEPRECATIONS_DISABLED`, `TELEMETRY_ENDPOINT`, `SIGNUPS_ENABLED` and `MANIFEST_VERSION` had no effect.
