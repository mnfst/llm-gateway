import { createSignal, type Component } from 'solid-js';
import type { McpServerSummary } from 'manifest-shared';
import { deleteMcpServer } from '../services/api/mcp-servers.js';
import { toast } from '../services/toast-store.js';
import { useFocusTrap } from '../services/use-focus-trap.js';

interface Props {
  server: McpServerSummary;
  onClose: () => void;
  onDeleted: () => unknown;
}

const DeleteMcpServerModal: Component<Props> = (props) => {
  const [deleting, setDeleting] = createSignal(false);
  let card: HTMLDivElement | undefined;
  useFocusTrap(
    () => true,
    () => card,
    { fallbackFocus: () => document.getElementById('main-content') },
  );

  const remove = async () => {
    setDeleting(true);
    try {
      await deleteMcpServer(props.server.id);
      toast.success(`${props.server.name} deleted`);
      props.onDeleted();
    } catch {
      // fetchMutate already shows the error.
      setDeleting(false);
    }
  };

  return (
    <div
      class="modal-overlay"
      onClick={(e) => {
        if (e.target === e.currentTarget) props.onClose();
      }}
    >
      <div
        ref={card}
        class="modal-card"
        style="max-width: 440px;"
        role="dialog"
        aria-modal="true"
        aria-labelledby="delete-mcp-server-title"
        onKeyDown={(e) => {
          if (e.key === 'Escape') props.onClose();
        }}
      >
        <h2 class="modal-card__title" id="delete-mcp-server-title">
          Delete {props.server.name}
        </h2>
        <p class="modal-card__desc">
          Every key loses its tools at once, and the stored credentials are deleted. The tool calls
          already logged stay.
        </p>
        <div class="modal-card__footer">
          <button type="button" class="btn btn--ghost btn--sm" onClick={props.onClose}>
            Cancel
          </button>
          <button
            type="button"
            class="btn btn--danger btn--sm"
            disabled={deleting()}
            onClick={() => void remove()}
          >
            {deleting() ? <span class="spinner" /> : 'Delete server'}
          </button>
        </div>
      </div>
    </div>
  );
};

export default DeleteMcpServerModal;
