---
'manifest': patch
---

Custom providers: an o-series or GPT-5+ model (an Azure AI Foundry deployment, for example) now gets `max_completion_tokens`, the only output cap these models take. Manifest sent `max_tokens` instead, so a request with a cap, and every `/v1/messages` request, was refused with a 400.
