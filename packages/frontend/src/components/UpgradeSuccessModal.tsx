import { Show, type Component } from 'solid-js';
import { Portal } from 'solid-js/web';
import { CheckIcon } from './icons.jsx';

interface UpgradeSuccessModalProps {
  open: boolean;
  onClose: () => void;
}

const features = [
  'Unlimited routed requests',
  '365 days dashboard retention',
  'Basic support (platform issues, billing, licence activation)',
];

const UpgradeSuccessModal: Component<UpgradeSuccessModalProps> = (props) => {
  return (
    <Show when={props.open}>
      <Portal>
        <div
          class="modal-backdrop"
          onClick={() => props.onClose()}
          onKeyDown={(e) => {
            if (e.key === 'Escape') props.onClose();
          }}
        >
          <div
            class="modal upgrade-success-modal"
            role="dialog"
            aria-modal="true"
            aria-label="Upgrade successful"
            onClick={(e) => e.stopPropagation()}
          >
            <div class="upgrade-success-modal__body">
              <div class="upgrade-success-modal__icon">
                <CheckIcon size={20} />
              </div>
              <h2 class="upgrade-success-modal__title">You're now on the Pro plan</h2>
              <p class="upgrade-success-modal__subtitle">
                Your workspace has been upgraded. Here's what you now have access to:
              </p>
              <ul class="upgrade-success-modal__features">
                {features.map((f) => (
                  <li>
                    <CheckIcon />
                    <span>{f}</span>
                  </li>
                ))}
              </ul>
              <button
                class="btn btn--primary upgrade-success-modal__done"
                onClick={() => props.onClose()}
              >
                Done
              </button>
            </div>
          </div>
        </div>
      </Portal>
    </Show>
  );
};

export default UpgradeSuccessModal;
