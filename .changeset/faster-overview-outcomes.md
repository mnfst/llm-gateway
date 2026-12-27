---
'manifest': patch
---

The Overview loads much faster on accounts with a lot of traffic: request outcomes (success, healed, fallback, error) no longer join and sort every provider attempt of the period. Long ranges no longer fail with a server error on large self-hosted installs, and the bundled Compose file gives Postgres 256 MB of shared memory.
