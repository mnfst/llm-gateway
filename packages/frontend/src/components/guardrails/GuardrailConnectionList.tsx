import { createSignal, For, Show, type Component } from 'solid-js';
import { GUARDRAIL_PROVIDER_BY_ID, type GuardrailConnection } from 'manifest-shared';
import {
  guardrailCategoryLabel,
  type GuardrailServiceKind,
} from '../../services/guardrail-display.js';
import { toggleScrollFade } from '../../services/scroll-fade.js';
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

/** Past this many connections the list is capped in its card, as on the provider pages. */
const COLLAPSE_THRESHOLD = 6;
const LIST_ID = 'guardrail-connections';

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

/** One connection: its name, the service behind it, what it is set up for, and its actions. */
const GuardrailConnectionRow: Component<
  { kind: GuardrailServiceKind; connection: GuardrailConnection } & GuardrailConnectionActions
> = (props) => {
  const def = () => GUARDRAIL_PROVIDER_BY_ID[props.connection.provider];
  const detail = () =>
    props.kind === 'decision'
      ? props.connection.settings.model || '-'
      : guardrailCategoryLabel(props.connection.provider);

  return (
    <tr>
      <td>
        <span class="guardrail-row__name">
          <GuardrailMark provider={props.connection.provider} />
          <span>{props.connection.name}</span>
        </span>
      </td>
      <td>
        {def().name} <span class="guardrail-row__muted">· {def().vendor}</span>
      </td>
      <td class="guardrail-row__muted">{detail()}</td>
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

/** The headings of the list. The loading rows of the page sit under the same ones. */
export const GuardrailConnectionHead: Component<{ kind: GuardrailServiceKind }> = (props) => (
  <thead>
    <tr>
      <th>Connection</th>
      <th>{GUARDRAIL_CONNECTION_COLUMNS[props.kind].service}</th>
      <th>{GUARDRAIL_CONNECTION_COLUMNS[props.kind].detail}</th>
      <th>
        <span class="sr-only">Actions</span>
      </th>
    </tr>
  </thead>
);

/** "Show all 9 connections" under a capped list, "Show less" under an open one. */
const ConnectionsToggle: Component<{ count: number; expanded: boolean; onToggle: () => void }> = (
  props,
) => (
  <button
    type="button"
    class="connections-panel__toggle"
    aria-expanded={props.expanded}
    aria-controls={LIST_ID}
    onClick={() => props.onToggle()}
  >
    {props.expanded ? 'Show less' : `Show all ${props.count} connections`}
    <svg
      class="connections-panel__chevron"
      width="14"
      height="14"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width="2"
      stroke-linecap="round"
      stroke-linejoin="round"
      aria-hidden="true"
    >
      <polyline points="6 9 12 15 18 9" />
    </svg>
  </button>
);

/** The connections of the account, in the card the provider pages list theirs in. */
const GuardrailConnectionList: Component<
  { kind: GuardrailServiceKind; connections: GuardrailConnection[] } & GuardrailConnectionActions
> = (props) => {
  const [expanded, setExpanded] = createSignal(false);
  const collapsible = () => props.connections.length > COLLAPSE_THRESHOLD;
  let scroller: HTMLDivElement | undefined;

  const toggle = () => {
    setExpanded((open) => !open);
    // Opening takes the cap off, which drops the scroll position: the fade of
    // the capped list must not stay hidden when it is capped again.
    scroller!.scrollTop = 0;
    scroller!.parentElement!.classList.remove('scroll-panel--at-bottom');
  };

  return (
    <div
      class="panel connections-panel guardrails-connections"
      classList={{ 'connections-panel--collapsed': collapsible() && !expanded() }}
    >
      <div class="connections-panel__viewport">
        <div
          class="connections-panel__body"
          id={LIST_ID}
          ref={scroller}
          onScroll={toggleScrollFade}
        >
          <table class="data-table">
            <GuardrailConnectionHead kind={props.kind} />
            <tbody>
              <For each={props.connections}>
                {(connection) => (
                  <GuardrailConnectionRow
                    kind={props.kind}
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
      </div>
      <Show when={collapsible()}>
        <ConnectionsToggle
          count={props.connections.length}
          expanded={expanded()}
          onToggle={toggle}
        />
      </Show>
    </div>
  );
};

export default GuardrailConnectionList;
