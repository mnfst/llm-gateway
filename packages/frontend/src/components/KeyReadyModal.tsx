import { Show, type Component } from 'solid-js';
import ConnectPlatformBlock from './ConnectPlatformBlock.jsx';
import { useFocusTrap } from '../services/use-focus-trap.js';

/**
 * "Your key is ready": what a new key needs to send its first request, shown
 * once, right after the New key dialog created it. The instructions are
 * written for the platform chosen in that dialog; the platform is not asked
 * again here. Afterwards the block lives in the key's Settings, where the
 * platform can be changed.
 */
const KeyReadyModal: Component<{
  /** The key just created, or undefined when there is none to show. */
  apiKey: string | undefined;
  agentName: string;
  platform: string | null;
  onClose: () => void;
}> = (props) => {
  let card: HTMLDivElement | undefined;
  let done: HTMLButtonElement | undefined;
  useFocusTrap(
    () => !!props.apiKey,
    () => card,
    { initialFocus: () => done },
  );

  const handleKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Escape') props.onClose();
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
            platform. You find them again in this key&apos;s Settings, where you can also change its
            platform.
          </p>
          <ConnectPlatformBlock
            agentName={props.agentName}
            apiKey={props.apiKey}
            platform={props.platform}
            variant="plain"
            platformPicker={false}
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
