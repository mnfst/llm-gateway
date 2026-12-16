import { useNavigate } from '@solidjs/router';
import { createEffect, createSignal, on, Show, type Component } from 'solid-js';
import { deleteAgent } from '../services/api.js';
import { toast } from '../services/toast-store.js';

interface Props {
  agentName: () => string;
}

/** The Danger zone of a key's settings: delete the key once its name is typed. */
const SettingsDangerZone: Component<Props> = (props) => {
  const navigate = useNavigate();
  const [showDeleteModal, setShowDeleteModal] = createSignal(false);
  const [deleteConfirmName, setDeleteConfirmName] = createSignal('');
  const [deleting, setDeleting] = createSignal(false);

  // Another key's settings opened in-app: its dialog starts closed and empty.
  createEffect(
    on(
      props.agentName,
      () => {
        setShowDeleteModal(false);
        setDeleteConfirmName('');
      },
      { defer: true },
    ),
  );

  const handleDeleteAgent = async () => {
    const agentName = props.agentName();
    if (deleteConfirmName() !== agentName || deleting()) return;
    setDeleting(true);
    try {
      await deleteAgent(agentName);
      toast.success(`Key "${agentName}" deleted`);
      navigate('/keys', { replace: true });
    } catch {
      setDeleting(false);
    }
  };

  return (
    <>
      <h2 class="settings-section__title settings-section__title--danger">Danger zone</h2>
      <div class="settings-card settings-card--danger">
        <div class="settings-card__row">
          <div class="settings-card__label">
            <span class="settings-card__label-title">Delete this key</span>
            <span class="settings-card__label-desc">
              Permanently delete this key, its secret, and all its requests and analytics. This
              action cannot be undone.
            </span>
          </div>
          <div class="settings-card__control">
            <button
              class="btn btn--danger btn--sm"
              onClick={() => {
                setShowDeleteModal(true);
                setDeleteConfirmName('');
              }}
            >
              Delete key
            </button>
          </div>
        </div>
      </div>

      {/* -- Delete Modal ------------------------------ */}
      <Show when={showDeleteModal()}>
        <div
          class="modal-overlay"
          onClick={(e) => {
            if (e.target === e.currentTarget) setShowDeleteModal(false);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Escape') setShowDeleteModal(false);
          }}
        >
          <div
            class="modal-card"
            style="max-width: 440px;"
            role="dialog"
            aria-modal="true"
            aria-labelledby="delete-agent-modal-title"
            onKeyDown={(e) => {
              if (e.key === 'Enter' && e.target instanceof HTMLInputElement) {
                e.preventDefault();
                handleDeleteAgent();
              }
            }}
          >
            <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: var(--gap-lg);">
              <h3 id="delete-agent-modal-title" style="margin: 0; font-size: var(--font-size-lg);">
                Delete {props.agentName()}
              </h3>
              <button
                style="background: none; border: none; cursor: pointer; color: hsl(var(--muted-foreground)); padding: 4px;"
                onClick={() => setShowDeleteModal(false)}
                aria-label="Close"
              >
                <svg
                  width="16"
                  height="16"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="2"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                  aria-hidden="true"
                >
                  <path d="M18 6 6 18" />
                  <path d="m6 6 12 12" />
                </svg>
              </button>
            </div>
            <p style="font-size: var(--font-size-sm); color: hsl(var(--muted-foreground)); margin-bottom: var(--gap-md);">
              This will permanently delete the{' '}
              <strong style="color: hsl(var(--foreground));">{props.agentName()}</strong> key and
              all its data. This action cannot be undone.
            </p>
            <label
              for="delete-confirm-input"
              style="display: block; font-size: var(--font-size-sm); color: hsl(var(--foreground)); margin-bottom: var(--gap-sm);"
            >
              To confirm, type <strong>"{props.agentName()}"</strong> in the box below
            </label>
            <input
              ref={(el) => setTimeout(() => el.focus(), 200)}
              id="delete-confirm-input"
              class="auth-form__input"
              type="text"
              value={deleteConfirmName()}
              onInput={(e) => setDeleteConfirmName(e.currentTarget.value)}
              placeholder={props.agentName()}
              style="width: 100%; margin-bottom: var(--gap-lg);"
            />
            <button
              class="btn btn--danger btn--sm"
              style="width: 100%;"
              disabled={deleteConfirmName() !== props.agentName() || deleting()}
              onClick={handleDeleteAgent}
            >
              {deleting() ? (
                <>
                  <span class="spinner" />
                  <span class="sr-only">Deleting...</span>
                </>
              ) : (
                'Delete this key'
              )}
            </button>
          </div>
        </div>
      </Show>
    </>
  );
};

export default SettingsDangerZone;
