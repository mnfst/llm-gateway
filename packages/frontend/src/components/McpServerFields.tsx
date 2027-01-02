import { For, Show, type Component } from 'solid-js';
import {
  MCP_SERVER_NAME_MAX_LENGTH,
  MCP_SERVER_SLUG_MAX_LENGTH,
  type McpServerAuthType,
} from 'manifest-shared';
import type { McpServerForm } from '../services/mcp-server-form.js';
import Select from './Select.jsx';

const AUTH_OPTIONS: { value: McpServerAuthType; label: string }[] = [
  { value: 'none', label: 'None' },
  { value: 'bearer', label: 'Bearer token' },
  { value: 'headers', label: 'Custom headers' },
];

interface Props {
  form: McpServerForm;
  /** Names of the headers stored for this server. */
  storedHeaders: string[];
  disabled: boolean;
}

const HeaderFields: Component<Props> = (props) => (
  <>
    <For each={props.form.headers}>
      {(field, index) => (
        <div class="mcp-form__header-row">
          <input
            class="modal-card__input"
            aria-label={`Header ${index() + 1} name`}
            placeholder="X-Api-Key"
            autocomplete="off"
            value={field.name}
            disabled={props.disabled}
            onInput={(e) => props.form.setHeader(index(), { name: e.currentTarget.value })}
          />
          <input
            class="modal-card__input"
            type="password"
            aria-label={`Header ${index() + 1} value`}
            placeholder="Value"
            autocomplete="new-password"
            value={field.value}
            disabled={props.disabled}
            onInput={(e) => props.form.setHeader(index(), { value: e.currentTarget.value })}
          />
          <button
            type="button"
            class="btn btn--ghost btn--sm"
            aria-label={`Remove header ${index() + 1}`}
            disabled={props.disabled || props.form.headers.length === 1}
            onClick={() => props.form.removeHeader(index())}
          >
            Remove
          </button>
        </div>
      )}
    </For>
    <button
      type="button"
      class="btn btn--outline btn--sm"
      disabled={props.disabled}
      onClick={() => props.form.addHeader()}
    >
      Add header
    </button>
  </>
);

const McpServerFields: Component<Props> = (props) => (
  <>
    <label class="modal-card__field-label" for="mcp-server-name">
      Name
    </label>
    <input
      id="mcp-server-name"
      class="modal-card__input"
      maxlength={MCP_SERVER_NAME_MAX_LENGTH}
      placeholder="Linear"
      value={props.form.name()}
      disabled={props.disabled}
      onInput={(e) => props.form.setName(e.currentTarget.value)}
    />

    <label class="modal-card__field-label" for="mcp-server-url">
      URL
    </label>
    <input
      id="mcp-server-url"
      class="modal-card__input"
      type="url"
      placeholder="https://mcp.example.com/mcp"
      value={props.form.url()}
      disabled={props.disabled}
      onInput={(e) => props.form.setUrl(e.currentTarget.value)}
    />

    <label class="modal-card__field-label" for="mcp-server-slug">
      Tool prefix
    </label>
    <input
      id="mcp-server-slug"
      class="modal-card__input"
      maxlength={MCP_SERVER_SLUG_MAX_LENGTH}
      placeholder={props.form.prefix()}
      value={props.form.slug()}
      disabled={props.disabled}
      aria-describedby="mcp-server-slug-hint"
      onInput={(e) => props.form.setSlug(e.currentTarget.value)}
    />
    <p class="modal-card__field-hint" id="mcp-server-slug-hint">
      Agents see a tool named <code>search</code> as <code>{props.form.prefix()}_search</code>.
      Changing the prefix renames the tools for every key.
    </p>

    <div class="modal-card__field-label">Authentication</div>
    <Select
      label="Authentication"
      options={AUTH_OPTIONS}
      value={props.form.authType()}
      disabled={props.disabled}
      onChange={(value) => props.form.setAuthType(value as McpServerAuthType)}
    />

    <Show when={props.form.authType() === 'bearer'}>
      <label class="modal-card__field-label" for="mcp-server-token">
        Token
      </label>
      <input
        id="mcp-server-token"
        class="modal-card__input"
        type="password"
        autocomplete="new-password"
        value={props.form.token()}
        disabled={props.disabled}
        onInput={(e) => props.form.setToken(e.currentTarget.value)}
      />
    </Show>
    <Show when={props.form.authType() === 'headers'}>
      <div class="modal-card__field-label">Headers</div>
      <HeaderFields {...props} />
    </Show>
    <Show when={props.form.authType() !== 'none'}>
      <p class="modal-card__field-hint">
        {props.form.keepsCredentials()
          ? `Stored: ${props.storedHeaders.join(', ')}. Leave empty to keep, or type new credentials to replace them.`
          : 'Encrypted when stored, sent only to this server, and never shown again.'}
      </p>
    </Show>
  </>
);

export default McpServerFields;
