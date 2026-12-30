import { Show, type Component } from 'solid-js';
import {
  WORKFLOW_PRIVATE_KEY,
  WORKFLOW_PRIVATE_VALUE,
  workflowMetadataHeader,
  type WorkflowInferenceNode,
} from 'manifest-shared';

interface Props {
  node: WorkflowInferenceNode;
  onChange: (patch: Partial<WorkflowInferenceNode>) => void;
}

type Mark = [key: string, value: string];

function cleanKey(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, '')
    .slice(0, 32);
}

function cleanValue(raw: string): string {
  return raw.replace(/[^\x20-\x7E]/g, '').slice(0, 128);
}

/** Key and value of the metadata. An emptied field goes back to what it held. */
const MarkInputs: Component<{ mark: Mark; onSet: (key: string, value: string) => void }> = (
  props,
) => (
  <div class="wf-pair">
    <input
      class="modal-card__input wf-input"
      type="text"
      aria-label="Metadata key"
      autocomplete="off"
      spellcheck={false}
      value={props.mark[0]}
      onChange={(event) => {
        const key = cleanKey(event.currentTarget.value);
        if (key) props.onSet(key, props.mark[1]);
        else event.currentTarget.value = props.mark[0];
      }}
    />
    <span class="wf-pair__equals">=</span>
    <input
      class="modal-card__input wf-input"
      type="text"
      aria-label="Metadata value"
      autocomplete="off"
      spellcheck={false}
      value={props.mark[1]}
      onChange={(event) => {
        const value = cleanValue(event.currentTarget.value).trim();
        if (value) props.onSet(props.mark[0], value);
        else event.currentTarget.value = props.mark[1];
      }}
    />
  </div>
);

const MarkHint: Component<{ mark: Mark | undefined }> = (props) => (
  <p class="wf-field__hint">
    <Show
      when={props.mark}
      fallback="Adds metadata to every answer of this model. Your app sends it back with the next message, and an If step that reads it sends the conversation here again."
    >
      {(mark) => (
        <>
          Every answer of this model carries <code>metadata.{mark()[0]}</code> in its body and a{' '}
          <code>{workflowMetadataHeader(mark()[0])}</code> header. Send it back with the next
          message, and add an If step that reads this metadata to send the conversation here again.
        </>
      )}
    </Show>
  </p>
);

/** The metadata a model adds to its answers, which keeps a conversation on it. */
export const ResponseMark: Component<Props> = (props) => {
  const mark = () => Object.entries(props.node.metadata)[0] as Mark | undefined;
  const setMark = (key: string, value: string) => props.onChange({ metadata: { [key]: value } });
  const toggle = () =>
    mark()
      ? props.onChange({ metadata: {} })
      : setMark(WORKFLOW_PRIVATE_KEY, WORKFLOW_PRIVATE_VALUE);
  return (
    <div class="wf-field">
      <div class="wf-field__row">
        <span class="wf-field__label">Keep the conversation on this model</span>
        <button
          type="button"
          class="settings-switch"
          classList={{ 'settings-switch--on': mark() !== undefined }}
          role="switch"
          aria-checked={mark() !== undefined}
          aria-label="Keep the conversation on this model"
          onClick={toggle}
        >
          <span class="settings-switch__track">
            <span class="settings-switch__thumb" />
          </span>
        </button>
      </div>
      <Show when={mark()}>{(pair) => <MarkInputs mark={pair()} onSet={setMark} />}</Show>
      <MarkHint mark={mark()} />
    </div>
  );
};
