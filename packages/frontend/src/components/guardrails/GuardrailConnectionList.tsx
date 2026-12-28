import { For, Show, type Component } from 'solid-js';
import { GUARDRAIL_PROVIDER_BY_ID, type GuardrailConnection } from 'manifest-shared';
import { GUARDRAIL_RETURNS_LABELS } from '../../services/guardrail-display.js';
import GuardrailMark from './GuardrailMark.jsx';

export interface GuardrailConnectionActions {
  onTest: (connection: GuardrailConnection) => void;
  onEdit: (connection: GuardrailConnection) => void;
  onRemove: (connection: GuardrailConnection) => void;
}

const RowAction: Component<{
  verb: 'Test' | 'Edit' | 'Remove';
  connection: GuardrailConnection;
  onClick: (connection: GuardrailConnection) => void;
}> = (props) => (
  <button
    type="button"
    class="btn btn--sm"
    classList={{ 'btn--danger': props.verb === 'Remove', 'btn--outline': props.verb !== 'Remove' }}
    aria-label={`${props.verb} ${props.connection.name}`}
    onClick={() => props.onClick(props.connection)}
  >
    {props.verb}
  </button>
);

/** One connected guardrail: its name, the guardrail behind it, what it returns, and its actions. */
const GuardrailConnectionRow: Component<
  { connection: GuardrailConnection } & GuardrailConnectionActions
> = (props) => {
  const def = () => GUARDRAIL_PROVIDER_BY_ID[props.connection.provider];

  return (
    <tr>
      <td>
        <span class="guardrail-row__name">
          <GuardrailMark provider={props.connection.provider} />
          <span>{props.connection.name}</span>
        </span>
      </td>
      <td>
        {def().name} <span class="guardrail-row__vendor">· {def().vendor}</span>
      </td>
      <td class="guardrail-row__returns">{GUARDRAIL_RETURNS_LABELS[def().returns]}</td>
      <td>
        <span class="guardrail-row__actions">
          <RowAction verb="Test" connection={props.connection} onClick={props.onTest} />
          <RowAction verb="Edit" connection={props.connection} onClick={props.onEdit} />
          <RowAction verb="Remove" connection={props.connection} onClick={props.onRemove} />
        </span>
      </td>
    </tr>
  );
};

/** The guardrails the account connected, or a line that says there is none yet. */
const GuardrailConnectionList: Component<
  { connections: GuardrailConnection[] } & GuardrailConnectionActions
> = (props) => (
  <Show
    when={props.connections.length > 0}
    fallback={
      <div class="panel empty-state guardrails-empty">
        <div class="empty-state__title">No guardrail connected yet</div>
        <p>Connect one from the list below.</p>
      </div>
    }
  >
    <div class="panel guardrails-connected">
      <table class="data-table">
        <thead>
          <tr>
            <th>Name</th>
            <th>Guardrail</th>
            <th>Returns</th>
            <th>
              <span class="sr-only">Actions</span>
            </th>
          </tr>
        </thead>
        <tbody>
          <For each={props.connections}>
            {(connection) => (
              <GuardrailConnectionRow
                connection={connection}
                onTest={props.onTest}
                onEdit={props.onEdit}
                onRemove={props.onRemove}
              />
            )}
          </For>
        </tbody>
      </table>
    </div>
  </Show>
);

export default GuardrailConnectionList;
