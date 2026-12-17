import { createSignal, createEffect, Show, type Component } from 'solid-js';
import { Portal } from 'solid-js/web';
import { MAX_LIMIT_THRESHOLD, limitThresholdProblem } from 'manifest-shared';
import { useFocusTrap } from '../services/use-focus-trap.js';

export interface LimitRuleData {
  metric_type: string;
  threshold: number;
  period: string;
  action: string;
}

interface Props {
  open: boolean;
  onClose: () => void;
  /** Answers false when the save failed: the form then keeps what the user typed. */
  onSave: (data: LimitRuleData) => Promise<boolean | void> | boolean | void;
  editData?: LimitRuleData | null;
  hasProvider?: boolean;
  /** Period a new rule starts with: "day" for a key, "month" for a tag. */
  defaultPeriod?: string;
  /** Sentence under the title that says what the limit counts. */
  description?: string;
}

const LimitRuleModal: Component<Props> = (props) => {
  const [blockEnabled, setBlockEnabled] = createSignal(false);
  const [metricType, setMetricType] = createSignal<string>('tokens');
  const [threshold, setThreshold] = createSignal<string>('');
  const [period, setPeriod] = createSignal<string>('day');

  // "Alert" sends an email; "Block" sends it and refuses new requests.
  const actionValue = () => (blockEnabled() ? 'both' : 'notify');

  const reset = () => {
    setBlockEnabled(false);
    setMetricType('tokens');
    setThreshold('');
    setPeriod(props.defaultPeriod ?? 'day');
  };

  createEffect(() => {
    if (props.open && props.editData) {
      const d = props.editData;
      setMetricType(d.metric_type);
      setThreshold(String(d.threshold));
      setPeriod(d.period);
      setBlockEnabled(d.action === 'block' || d.action === 'both');
    } else if (props.open) {
      reset();
    }
  });

  const [saving, setSaving] = createSignal(false);

  /** The API's refusal of a positive threshold, shown before the request is sent. */
  const thresholdProblem = () => {
    const val = Number(threshold());
    if (!threshold() || isNaN(val) || val <= 0) return null;
    return limitThresholdProblem(metricType() === 'cost' ? 'cost' : 'tokens', val);
  };

  const handleSave = async () => {
    if (saving()) return;
    const val = Number(threshold());
    if (isNaN(val) || val <= 0 || thresholdProblem()) return;
    setSaving(true);
    try {
      const saved = await props.onSave({
        metric_type: metricType(),
        threshold: val,
        period: period(),
        action: actionValue(),
      });
      if (saved !== false) reset();
    } finally {
      setSaving(false);
    }
  };

  const handleClose = () => {
    reset();
    props.onClose();
  };

  const isEdit = () => !!props.editData;

  // Focus goes to the first field on open and back to the opener on close.
  let card: HTMLDivElement | undefined;
  useFocusTrap(
    () => props.open,
    () => card,
  );

  return (
    <Portal>
      <Show when={props.open}>
        <div class="modal-overlay" onClick={() => handleClose()}>
          <div
            ref={card}
            class="modal-card"
            role="dialog"
            aria-modal="true"
            aria-labelledby="limit-modal-title"
            onClick={(e) => e.stopPropagation()}
            onKeyDown={(e) => {
              if (
                e.key === 'Enter' &&
                (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement)
              ) {
                e.preventDefault();
                handleSave();
              }
              if (e.key === 'Escape') handleClose();
            }}
          >
            <h2 class="modal-card__title" id="limit-modal-title">
              {isEdit() ? 'Edit rule' : 'Create rule'}
            </h2>
            <p class="modal-card__desc">
              {props.description ??
                "You'll receive an email alert when usage exceeds the threshold."}
            </p>

            <label class="modal-card__field-label" for="limit-metric-select" style="margin-top: 0;">
              Metric
            </label>
            <select
              id="limit-metric-select"
              class="select notification-modal__select"
              value={metricType()}
              onChange={(e) => setMetricType(e.currentTarget.value)}
            >
              <option value="tokens">Tokens</option>
              <option value="cost">Cost (USD)</option>
            </select>

            <div class="limit-modal__row">
              <div class="limit-modal__col">
                <label class="modal-card__field-label" for="limit-threshold-input">
                  Threshold
                </label>
                <input
                  id="limit-threshold-input"
                  class="modal-card__input"
                  type="number"
                  min="0"
                  max={MAX_LIMIT_THRESHOLD}
                  step={metricType() === 'cost' ? '0.01' : '1'}
                  placeholder={metricType() === 'cost' ? 'e.g. 10.00' : 'e.g. 50000'}
                  value={threshold()}
                  onInput={(e) => setThreshold(e.currentTarget.value)}
                  aria-invalid={thresholdProblem() ? 'true' : undefined}
                  aria-describedby={thresholdProblem() ? 'limit-threshold-error' : undefined}
                />
                <Show when={thresholdProblem()}>
                  {(problem) => (
                    <p id="limit-threshold-error" class="modal-card__field-error" role="alert">
                      {problem()}
                    </p>
                  )}
                </Show>
              </div>
              <div class="limit-modal__col">
                <label class="modal-card__field-label" for="limit-period-select">
                  Period
                </label>
                <select
                  id="limit-period-select"
                  class="select notification-modal__select"
                  value={period()}
                  onChange={(e) => setPeriod(e.currentTarget.value)}
                >
                  <option value="hour">Per hour</option>
                  <option value="day">Per day</option>
                  <option value="week">Per week</option>
                  <option value="month">Per month</option>
                </select>
              </div>
            </div>

            <fieldset class="limit-action">
              <legend class="modal-card__field-label">When the limit is reached</legend>
              <div class="limit-action__options">
                <label
                  class="limit-action__option"
                  classList={{ 'limit-action__option--active': !blockEnabled() }}
                >
                  <input
                    type="radio"
                    name="limit-action"
                    value="notify"
                    checked={!blockEnabled()}
                    onChange={() => setBlockEnabled(false)}
                  />
                  <span class="limit-action__title">Alert</span>
                  <span class="limit-action__hint">Send an email, keep serving requests</span>
                </label>
                <label
                  class="limit-action__option"
                  classList={{ 'limit-action__option--active': blockEnabled() }}
                >
                  <input
                    type="radio"
                    name="limit-action"
                    value="both"
                    checked={blockEnabled()}
                    onChange={() => setBlockEnabled(true)}
                  />
                  <span class="limit-action__title">Block</span>
                  <span class="limit-action__hint">Send an email and block new requests</span>
                </label>
              </div>
            </fieldset>

            <div class="modal-card__footer">
              <button
                class="btn btn--primary btn--sm"
                disabled={
                  !threshold() || Number(threshold()) <= 0 || !!thresholdProblem() || saving()
                }
                onClick={handleSave}
              >
                {saving() ? <span class="spinner" /> : isEdit() ? 'Save changes' : 'Create rule'}
              </button>
            </div>
          </div>
        </div>
      </Show>
    </Portal>
  );
};

export default LimitRuleModal;
