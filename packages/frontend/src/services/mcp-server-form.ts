import { createSignal } from 'solid-js';
import { createStore } from 'solid-js/store';
import { mcpServerSlug, type McpServerAuthType, type McpServerSummary } from 'manifest-shared';
import type { McpServerBody } from './api/mcp-servers.js';

export interface HeaderField {
  name: string;
  value: string;
}

const emptyHeader = (): HeaderField => ({ name: '', value: '' });

/**
 * The fields of the "Add / Edit MCP server" dialog and the request they make.
 * Stored credentials never come back from the API, so on an existing server
 * empty credential fields mean "keep what is stored".
 */
export function createMcpServerForm(server?: McpServerSummary) {
  const [name, setName] = createSignal(server?.name ?? '');
  const [url, setUrl] = createSignal(server?.url ?? '');
  const [slug, setSlug] = createSignal(server?.slug ?? '');
  const [authType, setAuthType] = createSignal<McpServerAuthType>(server?.auth_type ?? 'none');
  const [token, setToken] = createSignal('');
  const [headers, setHeaders] = createStore<HeaderField[]>([emptyHeader()]);

  const filledHeaders = () => headers.filter((field) => field.name.trim() || field.value.trim());
  const typedCredentials = () =>
    authType() === 'bearer' ? token().trim() !== '' : filledHeaders().length > 0;
  const halfHeader = () =>
    filledHeaders().some((field) => !field.name.trim() || !field.value.trim());
  /** The server has credentials of the chosen kind, which stay unless replaced. */
  const keepsCredentials = () =>
    Boolean(server?.has_credentials) && server?.auth_type === authType() && !typedCredentials();

  const credentials = (): McpServerBody => {
    if (authType() === 'none' || keepsCredentials()) return {};
    if (authType() === 'bearer') return { token: token().trim() };
    return {
      headers: Object.fromEntries(
        filledHeaders().map((field) => [field.name.trim(), field.value.trim()]),
      ),
    };
  };

  return {
    name,
    setName,
    url,
    setUrl,
    slug,
    setSlug,
    authType,
    setAuthType,
    token,
    setToken,
    headers,
    setHeader: (index: number, field: Partial<HeaderField>) => setHeaders(index, field),
    addHeader: () => setHeaders(headers.length, emptyHeader()),
    removeHeader: (index: number) => setHeaders((all) => all.filter((_, at) => at !== index)),
    keepsCredentials,
    /** The prefix the tools get: the one typed, or the one the name gives. */
    prefix: () => slug().trim() || mcpServerSlug(name()),
    canSubmit: () =>
      name().trim() !== '' &&
      url().trim() !== '' &&
      (authType() === 'none' || keepsCredentials() || typedCredentials()) &&
      !(authType() === 'headers' && halfHeader()),
    /** `existing`: the request changes a server, which keeps the fields left out. */
    body: (existing = false): McpServerBody => ({
      name: name().trim(),
      url: url().trim(),
      // Left out when a new server has none: the API picks a free one from the name.
      ...(slug().trim() || existing ? { slug: slug().trim() || mcpServerSlug(name()) } : {}),
      auth_type: authType(),
      ...credentials(),
    }),
  };
}

export type McpServerForm = ReturnType<typeof createMcpServerForm>;
