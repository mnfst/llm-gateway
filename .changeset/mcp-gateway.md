---
'manifest': minor
---

Give your agents the tools of your MCP servers through one endpoint. Add an MCP server once on the new MCP servers page (with no authentication, a bearer token or custom headers), then choose on each key which servers and which of their tools it may use. The agent's MCP client connects to `/v1/mcp` with its Manifest key and never sees the credentials of the servers. Nothing is on by default, and every tool call is logged with its key, server, tool, outcome and duration, without its arguments or result. `MCP_TOOL_TIMEOUT_MS` sets how long a call may take (60 seconds by default).
