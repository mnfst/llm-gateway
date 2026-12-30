import { createSignal, For, Show, type Component } from 'solid-js';
import type { GuardrailConnection } from 'manifest-shared';
import type { GuardrailServiceKind } from '../../services/guardrail-display.js';
import { toggleScrollFade } from '../../services/scroll-fade.js';
import GuardrailConnectionRow, {
  GUARDRAIL_CONNECTION_COLUMNS,
  type GuardrailConnectionActions,
} from './GuardrailConnectionRow.jsx';

/** Past this many connections the list is capped in its card, as on the provider pages. */
const COLLAPSE_THRESHOLD = 6;
const LIST_ID = 'guardrail-connections';

/** The headings of the list. The loading rows of the page sit under the same ones. */
export const GuardrailConnectionHead: Component<{ kind: GuardrailServiceKind }> = (props) => (
  <thead>
    <tr>
      <th>Connection</th>
      <th>{GUARDRAIL_CONNECTION_COLUMNS[props.kind].service}</th>
      <th class="guardrail-row__detail">{GUARDRAIL_CONNECTION_COLUMNS[props.kind].detail}</th>
      <th>Status</th>
      <th>Used by</th>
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
