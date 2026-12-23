---
"manifest": patch
---

Accept the agent key in the `x-api-key` header on the gateway endpoints, so Anthropic SDKs and tools that send it there (the default for `/v1/messages`) authenticate. `Authorization` still wins when both are set.
