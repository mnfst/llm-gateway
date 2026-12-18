---
"manifest": patch
---

Keep the status and error type of Anthropic streaming errors (such as `overloaded_error` or `rate_limit_error`) instead of reporting them as a generic 502 `api_error`
