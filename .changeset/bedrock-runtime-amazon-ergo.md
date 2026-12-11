---
'manifest': patch
---

Bedrock discovery now lists the `us.` and `global.` Runtime inference profiles of Amazon Ergo-1.0; as for the Bedrock Runtime GPT profiles that reject reasoning effort `none`, Chat Completions requests with function tools to them are served through Runtime Responses unless `BEDROCK_RUNTIME_CHAT_VIA_RESPONSES=false`.
