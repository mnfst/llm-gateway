---
'manifest': patch
---

Streaming requests now fall back when the provider ends an HTTP 200 stream without any output and reports no prompt tokens, as non-streaming requests already do. Before, the client got an empty answer and the request was counted as a success.
