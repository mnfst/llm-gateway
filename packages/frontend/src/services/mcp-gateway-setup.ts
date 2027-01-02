import { MCP_GATEWAY_CLIENT_NAME, MCP_GATEWAY_PATH, PLATFORM_ICONS } from 'manifest-shared';
import { installOrigin } from './install-endpoints.js';

export interface GatewayClientSetup {
  id: string;
  label: string;
  icon?: string;
  language: string;
  code: string;
}

/** Where an agent's MCP client connects with its key. */
export function mcpGatewayEndpoint(): string {
  return `${installOrigin()}${MCP_GATEWAY_PATH}`;
}

const json = (value: unknown) => JSON.stringify(value, null, 2);

/**
 * One snippet per client. The entry is named `manifest-tools` everywhere, since
 * `manifest` is the name of the management server's.
 */
export function gatewayClientSetups(
  url: string,
  key: string,
): [GatewayClientSetup, ...GatewayClientSetup[]] {
  const name = MCP_GATEWAY_CLIENT_NAME;
  const headers = { Authorization: `Bearer ${key}` };
  return [
    {
      id: 'claude-code',
      label: 'Claude Code',
      icon: PLATFORM_ICONS['claude-code'],
      language: 'bash',
      code: `claude mcp add --transport http ${name} ${url} --header "Authorization: Bearer ${key}"`,
    },
    {
      id: 'codex',
      label: 'Codex',
      icon: PLATFORM_ICONS.codex,
      language: 'bash',
      code: `export MANIFEST_TOOLS_KEY=${key}\ncodex mcp add ${name} --url ${url} --bearer-token-env-var MANIFEST_TOOLS_KEY`,
    },
    {
      id: 'opencode',
      label: 'OpenCode',
      icon: PLATFORM_ICONS.opencode,
      language: 'json',
      code: json({
        $schema: 'https://opencode.ai/config.json',
        mcp: { [name]: { type: 'remote', url, headers, oauth: false, enabled: true } },
      }),
    },
    {
      id: 'vibe',
      label: 'Vibe',
      icon: '/icons/providers/mistral.svg',
      language: 'toml',
      code: `[[mcp_servers]]\nname = "${name}"\ntransport = "streamable-http"\nurl = "${url}"\nheaders = { Authorization = "Bearer ${key}" }`,
    },
    {
      id: 'other',
      label: 'Other',
      icon: PLATFORM_ICONS.other,
      language: 'json',
      code: json({ mcpServers: { [name]: { url, headers } } }),
    },
  ];
}
