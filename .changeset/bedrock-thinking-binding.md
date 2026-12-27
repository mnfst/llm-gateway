---
'manifest': patch
---

Recover Claude requests that Anthropic or Bedrock rejects with "The block is bound to a different conversation" after the system prompt, tools or history changed: Manifest resends the request once without the outdated thinking blocks, and keeps doing so for that conversation
