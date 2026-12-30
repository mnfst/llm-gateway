import { For, Show, createMemo, createSignal, type Component } from 'solid-js';
import type { WorkflowDefinition, WorkflowTestResult } from 'manifest-shared';
import type { AvailableModel } from '../../services/api.js';
import { formatMs, runSummary, stepsCost } from '../../services/workflow-display.js';
import { IconClose, IconPlay } from './icons.js';

interface Props {
  definition: WorkflowDefinition;
  models: AvailableModel[];
  result: WorkflowTestResult | null;
  running: boolean;
  onRun: (message: string, metadata: Record<string, string>) => void;
  onClose: () => void;
}

interface Mark {
  key: string;
  value: string;
}

/** Marks the workflow's If steps look for, offered as switches on a test request. */
export function testableMarks(definition: WorkflowDefinition): Mark[] {
  const marks = new Map<string, Mark>();
  for (const node of definition.nodes) {
    if (node.type !== 'condition' || node.source !== 'metadata' || node.key === '') continue;
    const value = node.operator === 'exists' ? 'true' : node.value;
    if (value !== '') marks.set(`${node.key}=${value}`, { key: node.key, value });
  }
  return [...marks.values()];
}

interface InputProps {
  message: string;
  running: boolean;
  onInput: (text: string) => void;
  onRun: () => void;
}

/** The message to test and the button that runs it (Enter runs, Shift+Enter breaks the line). */
const TestInput: Component<InputProps> = (props) => (
  <div class="wf-test__row">
    <textarea
      class="modal-card__input wf-input wf-input--area wf-test__input"
      rows={2}
      aria-label="Message to test"
      placeholder="Write a message a user could send, for example: Email jane.cooper@acme.com about invoice FR76 3000 6000 0112 3456 7890 189"
      value={props.message}
      onInput={(event) => props.onInput(event.currentTarget.value)}
      onKeyDown={(event) => {
        if (event.key !== 'Enter' || event.shiftKey) return;
        event.preventDefault();
        props.onRun();
      }}
    />
    <button
      type="button"
      class="btn btn--primary wf-test__run"
      disabled={props.running || props.message.trim() === ''}
      onClick={() => props.onRun()}
    >
      <IconPlay size={12} />
      <span>{props.running ? 'Running…' : 'Run'}</span>
    </button>
  </div>
);

const TestResult: Component<{ result: WorkflowTestResult; models: AvailableModel[] }> = (props) => (
  <div
    class="wf-test__result"
    classList={{
      'wf-test__result--error': !!props.result.error,
      'wf-test__result--blocked': props.result.outcome === 'blocked',
      'wf-test__result--review': props.result.outcome === 'review',
    }}
  >
    <span class="wf-test__arrow">→</span>
    <span class="wf-test__summary">{runSummary(props.result, props.models)}</span>
    <Show when={stepsCost(props.result)}>
      {(cost) => <span class="wf-test__time">steps: {cost()}</span>}
    </Show>
    <span class="wf-test__time">{formatMs(props.result.durationMs)}</span>
  </div>
);

/** What the test message turned into: sent to the model, then given back to the caller. */
const TestPreview: Component<{ result: WorkflowTestResult }> = (props) => (
  <Show
    when={props.result.preview}
    fallback={
      <Show when={props.result.blocked}>
        {(blocked) => (
          <dl class="wf-preview">
            <dt>The caller receives</dt>
            <dd
              class="wf-preview__text"
              classList={{
                'wf-preview__text--blocked': props.result.outcome !== 'review',
                'wf-preview__text--review': props.result.outcome === 'review',
              }}
            >
              {blocked().message}
            </dd>
          </dl>
        )}
      </Show>
    }
  >
    {(preview) => (
      <dl class="wf-preview">
        <dt>
          The model receives
          <Show when={props.result.masked > 0}>
            <span class="wf-preview__count">{props.result.masked} masked</span>
          </Show>
        </dt>
        <dd class="wf-preview__text">{preview().sent}</dd>
        <Show when={preview().restored !== null}>
          <dt>
            An answer that repeats it reaches the caller as
            <span class="wf-preview__count">{props.result.restored} restored</span>
          </dt>
          <dd class="wf-preview__text">{preview().restored}</dd>
        </Show>
      </dl>
    )}
  </Show>
);

interface MarksProps {
  marks: Mark[];
  isOn: (mark: Mark) => boolean;
  onToggle: (mark: Mark) => void;
}

/** One switch per mark an If step looks for: send it with the test request or not. */
const TestMarks: Component<MarksProps> = (props) => (
  <div class="wf-test__marks">
    <For each={props.marks}>
      {(mark) => (
        <button
          type="button"
          class="wf-chip-toggle"
          classList={{ 'wf-chip-toggle--on': props.isOn(mark) }}
          role="switch"
          aria-checked={props.isOn(mark)}
          onClick={() => props.onToggle(mark)}
        >
          Send {mark.key}={mark.value}
        </button>
      )}
    </For>
  </div>
);

/** Sends a sample message through the steps before the model and shows where it ends. */
const WorkflowTestPanel: Component<Props> = (props) => {
  const [message, setMessage] = createSignal('');
  const [active, setActive] = createSignal<Record<string, string>>({});
  const marks = createMemo(() => testableMarks(props.definition));
  const isOn = (mark: Mark) => active()[mark.key] === mark.value;
  const toggle = (mark: Mark) => {
    const next = { ...active() };
    if (isOn(mark)) delete next[mark.key];
    else next[mark.key] = mark.value;
    setActive(next);
  };
  const run = () => {
    const text = message().trim();
    if (text && !props.running) props.onRun(text, active());
  };

  return (
    <section class="wf-test wf-overlay" aria-label="Test the workflow">
      <header class="wf-test__header">
        <span class="wf-test__title">Test the workflow</span>
        <span class="wf-test__hint">Runs the steps for real, except the model that answers.</span>
        <button
          type="button"
          class="wf-icon-button"
          onClick={props.onClose}
          aria-label="Close test"
        >
          <IconClose size={15} />
        </button>
      </header>
      <TestInput message={message()} running={props.running} onInput={setMessage} onRun={run} />
      <div class="wf-test__footer">
        <TestMarks marks={marks()} isOn={isOn} onToggle={toggle} />
        <Show when={props.result}>
          {(result) => <TestResult result={result()} models={props.models} />}
        </Show>
      </div>
      <Show when={props.result}>{(result) => <TestPreview result={result()} />}</Show>
    </section>
  );
};

export default WorkflowTestPanel;
