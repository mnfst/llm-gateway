---
'manifest': patch
---

A new provider connection is now enabled only on the key (agent) it was connected for, plus the Playground, instead of on every key. Adding app B's provider key no longer gives app A's routes access to it. Pass `enableForAllAgents: true` to `POST /api/v1/routing/:agentName/providers` (or `all_agents: true` to the `manifest_provider_connect` MCP tool) to enable it on every key. Connections made from the workspace Providers page, from the Playground, with `mnfst provider connect` without `--agent`, custom provider definitions and the managed free provider still go to every key. Existing access is unchanged.
