---
"manifest": patch
---

Limits are more accurate and cheaper to check: an hourly block limit counts the current clock hour, thresholds go up to a trillion (whole numbers for tokens), `is_active: "false"` is refused instead of enabling a rule, the limit history shows when a limit resets and the right send time, block checks no longer re-sum the whole period on every request, and the test request reaches the gateway on its own listener instead of the public URL.
