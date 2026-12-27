---
'manifest': patch
---

The MCP tool `manifest_agent_configure` now puts every model of the provider you name on the connection you name, not only the first one. When a fallback cannot be used, the call fails before it changes the key.
