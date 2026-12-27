---
'manifest': patch
---

The MCP tool `manifest_agent_configure` now puts the fallbacks on the connection you name, not only the first model. When a fallback cannot be used, the call fails before it changes the key.
