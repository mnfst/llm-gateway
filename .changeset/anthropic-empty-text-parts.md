---
'manifest': patch
---

Anthropic routes: empty text parts in array message content are now dropped instead of being forwarded as empty text blocks, which Anthropic refuses with a 400. A tool result whose parts are all empty now maps to an empty string instead of the JSON-stringified parts.
