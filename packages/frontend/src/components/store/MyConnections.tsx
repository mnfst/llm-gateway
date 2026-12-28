import { For, Show, type Component } from 'solid-js';
import type { ConnectionUsage } from 'manifest-shared';
import {
  connectionProblem,
  connectionTitle,
  problemText,
  type Connection,
} from '../../services/connections.js';
import ProviderLogo from './ProviderLogo.jsx';

export interface MyConnectionsProps {
  connections: Connection[];
  /** Read to tell a connection that stopped working, never shown here. */
  usage: ReadonlyMap<string, ConnectionUsage>;
  selected: string | undefined;
  /** The same connection again takes the filter off. */
  onSelect: (id: string | undefined) => void;
}

/** The kinds of providers an account connects, in the order the list shows them. */
const KINDS: ReadonlyArray<{ label: string; has: (connection: Connection) => boolean }> = [
  { label: 'Subscription', has: (c) => c.authType === 'subscription' },
  { label: 'Pay per use', has: (c) => c.authType === 'api_key' && !c.custom },
  { label: 'Local', has: (c) => c.authType === 'local' },
  { label: 'Custom', has: (c) => c.authType === 'api_key' && c.custom },
];

/** The providers the account connected, each one a filter on the list of models. */
const MyConnections: Component<MyConnectionsProps> = (props) => {
  const kinds = () =>
    KINDS.map((kind) => ({ label: kind.label, rows: props.connections.filter(kind.has) })).filter(
      (kind) => kind.rows.length > 0,
    );

  return (
    <section class="store-filters__group my-connections" aria-labelledby="my-connections-title">
      <h3 class="store-filters__title" id="my-connections-title">
        My providers
      </h3>
      <For each={kinds()}>
        {(kind) => (
          <div class="my-connections__kind" role="group" aria-label={kind.label}>
            <div class="my-connections__type">{kind.label}</div>
            <For each={kind.rows}>
              {(connection) => {
                const problem = () => connectionProblem(connection, props.usage.get(connection.id));
                return (
                  <button
                    type="button"
                    class="my-connections__row"
                    classList={{
                      'my-connections__row--on': props.selected === connection.id,
                      'my-connections__row--off': !connection.active,
                    }}
                    aria-pressed={props.selected === connection.id}
                    onClick={() =>
                      props.onSelect(props.selected === connection.id ? undefined : connection.id)
                    }
                  >
                    <ProviderLogo id={connection.logoId} name={connection.name} size={16} />
                    <span class="my-connections__name">
                      {connectionTitle(connection, props.connections)}
                    </span>
                    <Show when={problem()}>
                      {(found) => (
                        <span
                          class="my-connections__problem"
                          role="img"
                          aria-label={problemText(found(), connection)}
                          title={problemText(found(), connection)}
                        >
                          ⚠
                        </span>
                      )}
                    </Show>
                  </button>
                );
              }}
            </For>
          </div>
        )}
      </For>
      <Show when={props.connections.length === 0}>
        <p class="store-filters__none">None yet. Add a provider to use its models.</p>
      </Show>
    </section>
  );
};

export default MyConnections;
