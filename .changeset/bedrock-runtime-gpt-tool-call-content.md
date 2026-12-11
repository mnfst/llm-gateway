---
'manifest': patch
---

Send `content: null` instead of an empty string on assistant tool-call turns to Amazon Bedrock GPT cross-Region inference profiles on Runtime Chat Completions. With the empty string, GPT-6.1 Terra could answer with an empty completion.
