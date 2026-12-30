import { For, Show, type Component } from 'solid-js';
import { A } from '@solidjs/router';
import { GUARDRAIL_PROVIDER_BY_ID, type GuardrailConnection } from 'manifest-shared';
import {
  GUARDRAIL_STATUS_LABELS,
  guardrailCategoryLabel,
  guardrailConnectionStatus,
  guardrailUsedBy,
  type GuardrailServiceKind,
} from '../../services/guardrail-display.js';
import { keyWorkflowPath } from '../../services/key-paths.js';
import GuardrailMark from './GuardrailMark.jsx';

export interface GuardrailConnectionActions {
  onTest: (connection: GuardrailConnection) => void;
  onEdit: (connection: GuardrailConnection) => void;
  onRemove: (connection: GuardrailConnection) => void;
}

interface ColumnCopy {
  /** Heading of the column that names the service behind a connection. */
  service: string;
  /** Heading of the column that says what a connection is set up for. */
  detail: string;
}

export const GUARDRAIL_CONNECTION_COLUMNS: Record<GuardrailServiceKind, ColumnCopy> = {
  guardrail: { service: 'Guardrail', detail: 'Category' },
  decision: { service: 'Provider', detail: 'Model' },
};

/** Past this many keys a row names the first ones and counts the rest. */
const USED_BY_SHOWN = 3;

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

/** "Active", or what keeps the connection from being called. */
const StatusBadge: Component<{ connection: GuardrailConnection }> = (props) => {
  const status = () => guardrailConnectionStatus(props.connection);
  return (
    <span class={`guardrail-status guardrail-status--${status()}`}>
      {GUARDRAIL_STATUS_LABELS[status()]}
    </span>
  );
};

interface UsedByProps {
  keys: string[];
  /** Names every key. A row of the list names the first ones and counts the rest. */
  all?: boolean;
  /** A link was followed: a dialog that shows the keys closes. */
  onNavigate?: () => void;
}

/** The keys whose workflow calls the connection, each a link to its Workflow tab. */
export const GuardrailUsedBy: Component<UsedByProps> = (props) => {
  const shown = () => (props.all ? props.keys : props.keys.slice(0, USED_BY_SHOWN));
  const rest = () => props.keys.slice(shown().length);
  return (
    <Show
      when={props.keys.length > 0}
      fallback={<span class="guardrail-row__muted">Not used</span>}
    >
      <ul class="guardrail-used-by" aria-label="Keys that use this connection">
        <For each={shown()}>
          {(name) => (
            <li>
              <A
                class="guardrail-used-by__key"
                href={keyWorkflowPath(name)}
                title={`Open the workflow of ${name}`}
                onClick={() => props.onNavigate?.()}
              >
                {name}
              </A>
            </li>
          )}
        </For>
        <Show when={rest().length > 0}>
          <li class="guardrail-row__muted" title={rest().join(', ')}>
            and {rest().length} more
          </li>
        </Show>
      </ul>
    </Show>
  );
};

/**
 * One connection: its name, the service behind it, what it is set up for,
 * whether it can be called, the keys that use it, and its actions. On a phone
 * the cells stack (guardrail-connections.css) and say their heading themselves (`data-label`).
 */
const GuardrailConnectionRow: Component<
  { kind: GuardrailServiceKind; connection: GuardrailConnection } & GuardrailConnectionActions
> = (props) => {
  const def = () => GUARDRAIL_PROVIDER_BY_ID[props.connection.provider];
  const columns = () => GUARDRAIL_CONNECTION_COLUMNS[props.kind];
  const detail = () =>
    props.kind === 'decision'
      ? props.connection.settings.model || '-'
      : guardrailCategoryLabel(props.connection.provider);

  return (
    <tr>
      <td class="guardrail-row__cell--name">
        <span class="guardrail-row__name">
          <GuardrailMark provider={props.connection.provider} />
          <span>{props.connection.name}</span>
        </span>
      </td>
      <td data-label={columns().service}>
        <span>
          {def().name} <span class="guardrail-row__muted">· {def().vendor}</span>
        </span>
      </td>
      <td class="guardrail-row__detail guardrail-row__muted" data-label={columns().detail}>
        {detail()}
      </td>
      <td data-label="Status">
        <StatusBadge connection={props.connection} />
      </td>
      <td data-label="Used by">
        <GuardrailUsedBy keys={guardrailUsedBy(props.connection)} />
      </td>
      <td class="guardrail-row__cell--actions">
        <span class="guardrail-row__actions">
          <RowAction verb="Test" connection={props.connection} onClick={props.onTest} />
          <RowAction verb="Edit" connection={props.connection} onClick={props.onEdit} />
          <RowAction verb="Remove" connection={props.connection} onClick={props.onRemove} />
        </span>
      </td>
    </tr>
  );
};

export default GuardrailConnectionRow;
