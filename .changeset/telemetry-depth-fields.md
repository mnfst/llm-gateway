---
'manifest': patch
---

The anonymous telemetry report of a self-hosted install now also says where it runs (Docker, Kubernetes, Railway…), how many accounts it has, how fast and how its requests end (served, saved by a fallback or Auto-fix, failed), where failures came from (provider, network, setup, limits, the caller's own request) and which features are set up. Still no prompts, model names, emails or keys. Opt out with `MANIFEST_TELEMETRY_DISABLED=1`.
