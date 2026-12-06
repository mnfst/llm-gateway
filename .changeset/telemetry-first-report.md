---
"manifest": patch
---

A self-hosted install that has not reported yet sends its first anonymous telemetry report one minute after it starts, instead of at a random time in its first 24 hours. The installer writes the telemetry opt-out into `.env` before the first start when run as `MANIFEST_TELEMETRY_DISABLED=1 bash install.sh`.
