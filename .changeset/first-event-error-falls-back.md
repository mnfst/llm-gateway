---
'manifest': patch
---

Streaming requests now fall back when the provider answers HTTP 200 and its first event is an error (OpenRouter does this when a free model is rate limited). Before, the error was passed to the client and the other models of the route were never tried.
