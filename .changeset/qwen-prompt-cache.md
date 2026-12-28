---
'manifest': patch
---

Qwen API key connections now mark prompts for Alibaba's explicit cache. Once the key's region was detected, Manifest had stopped adding the marker, so long conversations only got the cheaper price by chance.
