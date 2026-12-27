---
'manifest': patch
---

The Overview loads faster on accounts with a lot of traffic: its request outcomes (success, healed, fallback, error) and per-harness request counts no longer join and sort every provider attempt of the period. These widgets also no longer fail on long ranges when Postgres runs with Docker's default shared memory.
