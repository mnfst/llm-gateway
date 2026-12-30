import { For, Show, createMemo, createSignal, onCleanup, onMount, type Component } from 'solid-js';
import type { WorkflowDefinition, WorkflowTestResult } from 'manifest-shared';
import {
  formatMs,
  runSummary,
  stepsCost,
  type RunNames,
} from '../../services/workflow-run-display.js';
import {
  hasTagConditions,
  testableHeaders,
  testableMarks,
  type TestMark,
} from '../../services/workflow-test-inputs.js';
import { IconClose, IconPlay } from './icons.js';

interface Props {
  definition: WorkflowDefinition;
  /** What gives a run its names: the steps on the canvas and the routes of the key. */
  names: RunNames;
  result: WorkflowTestResult | null;
  running: boolean;
  onRun: (
    message: string,
    metadata: Record<string, string>,
    headers: Record<string, string>,
  ) => void;
  onClose: () => void;
  /** The height the box takes on the canvas, each time it changes. */
  onResize?: (height: number) => void;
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

const TestResult: Component<{ result: WorkflowTestResult; names: RunNames }> = (props) => (
  <div
    class="wf-test__result"
    classList={{
      'wf-test__result--error': !!props.result.error,
      'wf-test__result--blocked': props.result.outcome === 'blocked',
      'wf-test__result--review': props.result.outcome === 'review',
    }}
    role="status"
  >
    <span class="wf-test__arrow" aria-hidden="true">
      →
    </span>
    <span class="wf-test__summary">{runSummary(props.result, props.names)}</span>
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

interface ConditionsProps {
  definition: WorkflowDefinition;
  isOn: (mark: TestMark) => boolean;
  onToggle: (mark: TestMark) => void;
  headers: Record<string, string>;
  onHeader: (name: string, value: string) => void;
}

/**
 * What the If steps of the workflow look at, so a test can take each branch:
 * a switch per metadata value, a field per header. A tag is read from the key.
 */
const TestConditions: Component<ConditionsProps> = (props) => {
  const marks = createMemo(() => testableMarks(props.definition));
  const headers = createMemo(() => testableHeaders(props.definition));
  const tags = createMemo(() => hasTagConditions(props.definition));
  return (
    <Show when={marks().length > 0 || headers().length > 0 || tags()}>
      <div class="wf-test__conditions">
        <div class="wf-test__marks" role="group" aria-label="Sent with the test">
          <For each={marks()}>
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
          <For each={headers()}>
            {(header) => (
              <label class="wf-test__header-field">
                <span>{header.name} header</span>
                <input
                  class="modal-card__input wf-input"
                  type="text"
                  autocomplete="off"
                  spellcheck={false}
                  maxLength={128}
                  placeholder={header.example || 'not sent'}
                  value={props.headers[header.name] ?? ''}
                  onInput={(event) => props.onHeader(header.name, event.currentTarget.value)}
                />
              </label>
            )}
          </For>
        </div>
        <Show when={tags()}>
          <p class="wf-test__note">
            A condition on a key tag reads the tags this key has. A test cannot change them.
          </p>
        </Show>
      </div>
    </Show>
  );
};

/** Tells the canvas how much room the box takes, so the flow stays in view above it. */
function reportHeight(box: () => HTMLElement | undefined, props: Props): void {
  onMount(() => {
    const element = box();
    if (typeof ResizeObserver === 'undefined' || !element) return;
    const observer = new ResizeObserver(() => props.onResize?.(element.offsetHeight));
    observer.observe(element);
    onCleanup(() => observer.disconnect());
  });
}

/** Only the headers the workflow still reads, and only those given a value. */
function headersToSend(
  definition: WorkflowDefinition,
  typed: Record<string, string>,
): Record<string, string> {
  const read = new Set(testableHeaders(definition).map((header) => header.name));
  const filled = Object.entries(typed).filter(
    ([name, value]) => read.has(name) && value.trim() !== '',
  );
  return Object.fromEntries(filled.map(([name, value]) => [name, value.trim()]));
}

/** What a test does and does not run, and the way out of the box. */
const TestHeader: Component<{ onClose: () => void }> = (props) => (
  <header class="wf-test__header">
    <span class="wf-test__title">Test a request</span>
    <span class="wf-test__hint">
      Runs the steps before the model for real. The model is not called, and the steps after it do
      not run.
    </span>
    <button type="button" class="wf-icon-button" onClick={props.onClose} aria-label="Close test">
      <IconClose size={15} />
    </button>
  </header>
);

/** Sends a sample message through the steps before the model and shows where it ends. */
const WorkflowTestPanel: Component<Props> = (props) => {
  let box: HTMLElement | undefined;
  const [message, setMessage] = createSignal('');
  const [active, setActive] = createSignal<Record<string, string>>({});
  const [headers, setHeaders] = createSignal<Record<string, string>>({});
  const isOn = (mark: TestMark) => active()[mark.key] === mark.value;
  const toggle = (mark: TestMark) => {
    const next = { ...active() };
    if (isOn(mark)) delete next[mark.key];
    else next[mark.key] = mark.value;
    setActive(next);
  };
  const run = () => {
    const text = message().trim();
    if (!text || props.running) return;
    props.onRun(text, active(), headersToSend(props.definition, headers()));
  };
  reportHeight(() => box, props);

  return (
    <section ref={box} class="wf-test wf-overlay" aria-label="Test a request">
      <TestHeader onClose={props.onClose} />
      <TestInput message={message()} running={props.running} onInput={setMessage} onRun={run} />
      <TestConditions
        definition={props.definition}
        isOn={isOn}
        onToggle={toggle}
        headers={headers()}
        onHeader={(name, value) => setHeaders({ ...headers(), [name]: value })}
      />
      <Show when={props.result}>
        {(result) => (
          <>
            <TestResult result={result()} names={props.names} />
            <TestPreview result={result()} />
          </>
        )}
      </Show>
    </section>
  );
};

export default WorkflowTestPanel;
