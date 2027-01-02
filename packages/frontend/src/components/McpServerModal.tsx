import { createResource, createSignal, Show, type Component } from 'solid-js';
import type { McpServerDetail, McpServerSummary } from 'manifest-shared';
import { createMcpServer, getMcpServer, updateMcpServer } from '../services/api/mcp-servers.js';
import { createMcpServerForm } from '../services/mcp-server-form.js';
import { useFocusTrap } from '../services/use-focus-trap.js';
import McpServerFields from './McpServerFields.jsx';
import McpServerResult from './McpServerResult.jsx';

interface Props {
  /** The server to edit. Without one, the dialog adds a server. */
  server?: McpServerSummary;
  onClose: () => void;
  /** Called after each save, while the dialog shows the result. */
  onSaved: () => unknown;
}

/**
 * Adds or edits an MCP server. Saving connects to it, and the dialog stays open
 * on the result: the tools, or what to fix. A second save edits the same server.
 */
const McpServerModal: Component<Props> = (props) => {
  const initial = props.server;
  const form = createMcpServerForm(initial);
  const [saved, setSaved] = createSignal<McpServerDetail | null>(null);
  const [error, setError] = createSignal<string | null>(null);
  const [saving, setSaving] = createSignal(false);
  // The tools of a server being edited, until a save brings fresher ones.
  const [stored] = createResource(
    () => initial?.id,
    (id) =>
      getMcpServer(id).catch((err: unknown) => {
        setError(`Could not read the tools of this server: ${(err as Error).message}`);
        return undefined;
      }),
  );
  const result = () => saved() ?? stored();

  const submit = async (event: Event) => {
    event.preventDefault();
    if (saving() || !form.canSubmit()) return;
    setSaving(true);
    setError(null);
    try {
      const id = saved()?.id ?? initial?.id;
      const server = id
        ? await updateMcpServer(id, form.body(true))
        : await createMcpServer(form.body());
      form.setSlug(server.slug);
      setSaved(server);
      props.onSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  let card: HTMLFormElement | undefined;
  useFocusTrap(
    () => true,
    () => card,
    { initialFocus: () => card?.querySelector('input') ?? undefined },
  );

  return (
    <div
      class="modal-overlay"
      onClick={(e) => {
        if (e.target === e.currentTarget) props.onClose();
      }}
    >
      <form
        ref={card}
        class="modal-card mcp-form"
        role="dialog"
        aria-modal="true"
        aria-labelledby="mcp-server-modal-title"
        onSubmit={(e) => void submit(e)}
        onKeyDown={(e) => {
          // An open menu takes the first Escape.
          if (e.key !== 'Escape' || card?.querySelector('[aria-expanded="true"]')) return;
          props.onClose();
        }}
      >
        <h2 class="modal-card__title" id="mcp-server-modal-title">
          {initial ? 'Edit MCP server' : 'Add MCP server'}
        </h2>
        <p class="modal-card__desc">
          Manifest connects to the server and reads its tools. No key can use them until you turn
          the server on for it.
        </p>

        <McpServerFields
          form={form}
          storedHeaders={(saved() ?? initial)?.header_names ?? []}
          disabled={saving()}
        />

        <Show when={error()}>
          <p class="modal-card__field-error" role="alert">
            {error()}
          </p>
        </Show>
        <Show when={!saving() && !error() && result()}>
          {(server) => <McpServerResult server={server()} />}
        </Show>

        <div class="modal-card__footer">
          <button type="button" class="btn btn--ghost btn--sm" onClick={props.onClose}>
            {saved() ? 'Close' : 'Cancel'}
          </button>
          <button
            type="submit"
            class="btn btn--primary btn--sm"
            disabled={saving() || !form.canSubmit()}
          >
            {saving() ? <span class="spinner" /> : 'Save and connect'}
          </button>
        </div>
      </form>
    </div>
  );
};

export default McpServerModal;
