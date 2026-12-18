import { Show, type Component } from 'solid-js';
import type { AgentPlatform } from 'manifest-shared';
import ConnectPlatformBlock from './ConnectPlatformBlock.jsx';
import { useFocusTrap } from '../services/use-focus-trap.js';

/**
 * "Your key is ready": what a new key needs to send its first request, shown
 * once, right after the New key dialog created it. The same block stays on the
 * key's Overview until its first request, and in its Settings.
 */
const KeyReadyModal: Component<{
  /** The key just created, or undefined when there is none to show. */
  apiKey: string | undefined;
  agentName: string;
  platform: string | null;
  onClose: () => void;
  onPlatformSaved?: (platform: AgentPlatform) => void;
}> = (props) => {
  let card: HTMLDivElement | undefined;
  let done: HTMLButtonElement | undefined;
  useFocusTrap(
    () => !!props.apiKey,
    () => card,
    { initialFocus: () => done },
  );

  const handleKeyDown = (e: KeyboardEvent) => {
    // An open platform menu takes the Escape: it closes the menu only.
    if (e.key === 'Escape' && !document.querySelector('[role="listbox"]')) props.onClose();
  };

  return (
    <Show when={props.apiKey}>
      <div class="modal-overlay" onClick={() => props.onClose()}>
        <div
          ref={card}
          class="modal-card key-ready"
          role="dialog"
          aria-modal="true"
          aria-labelledby="key-ready-title"
          onClick={(e) => e.stopPropagation()}
          onKeyDown={handleKeyDown}
        >
          <h2 class="modal-card__title" id="key-ready-title">
            Your key is ready
          </h2>
          <p class="modal-card__desc">
            Give the instructions to your agent, or use the two values in any OpenAI-compatible
            platform. You find them again in this key&apos;s Settings.
          </p>
          <ConnectPlatformBlock
            agentName={props.agentName}
            apiKey={props.apiKey}
            platform={props.platform}
            variant="plain"
            onPlatformSaved={props.onPlatformSaved}
          />
          <div class="modal-card__footer">
            <button
              ref={done}
              type="button"
              class="btn btn--primary btn--sm"
              onClick={() => props.onClose()}
            >
              Done
            </button>
          </div>
        </div>
      </div>
    </Show>
  );
};

export default KeyReadyModal;
