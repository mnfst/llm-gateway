---
'manifest': patch
---

Gemini tool conversion no longer lets unsupported JSON Schema keywords (such as `additionalProperties`) through for a tool argument literally named `properties`, which Google rejected with a 400.
