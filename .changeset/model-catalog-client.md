---
'manifest': minor
---

Provider lists and model lists now come from Manifest's model catalog, so a model a provider ships reaches your model list without upgrading Manifest or clicking "Refresh models", and new providers with an OpenAI- or Anthropic-compatible API can be connected with just a key. The gateway checks the catalog every 15 minutes (a cheap conditional request) and only trusts a signed copy. Nothing you connected is removed: models only your key can see stay listed, and a shut-down model you route to stays on its route with its deprecation note. Without the catalog, the provider list bundled with this release is used: set `MODEL_CATALOG_DISABLED=true` to never fetch it, or `MODEL_CATALOG_URL` to read your own mirror. On self-hosted installs the request carries the anonymous install id only while telemetry is on. Self-hosted installs can check for a new catalog version on demand: "Check for model updates" on the Providers pages, or `mnfst catalog refresh`.
