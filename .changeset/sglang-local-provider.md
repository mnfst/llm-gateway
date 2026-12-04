---
'manifest': patch
---

Add SGLang as a first-class local provider. Model discovery reads the server's `GET /v1/models` catalog, so every model a server or router exposes is importable, and chat requests proxy through the OpenAI-compatible endpoint. Discovered ids carry a `sglang/` prefix (`sglang/Qwen/Qwen2.5-7B-Instruct`) so Hugging Face repo ids stay unambiguous; the prefix is stripped again before forwarding.
