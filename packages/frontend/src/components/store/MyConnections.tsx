import { For, Show, type Component } from 'solid-js';
import type { AuthType, ConnectionUsage } from 'manifest-shared';
import {
  CONNECTION_GROUP_LABELS,
  CONNECTION_GROUPS,
  connectionProblem,
  connectionTitle,
  problemText,
  type Connection,
} from '../../services/connections.js';
import { usageSummary } from '../../services/store-view.js';
import ProviderLogo from './ProviderLogo.jsx';

export interface MyConnectionsProps {
  connections: Connection[];
  usage: ReadonlyMap<string, ConnectionUsage>;
  usageLoading: boolean;
  selected: string | undefined;
  /** The same connection again takes the filter off. */
  onSelect: (id: string | undefined) => void;
  onAdd: () => void;
}

/** The account's connections, each one a filter on the list of models. */
const MyConnections: Component<MyConnectionsProps> = (props) => {
  const group = (type: AuthType) => props.connections.filter((c) => c.authType === type);
  const usageOf = (rows: Connection[]) =>
    rows.flatMap((connection) => props.usage.get(connection.id) ?? []);

  return (
    <section class="store-filters__group my-connections" aria-labelledby="my-connections-title">
      <div class="my-connections__head">
        <h3 class="store-filters__title" id="my-connections-title">
          My connections
        </h3>
        <button type="button" class="btn btn--ghost btn--sm" onClick={props.onAdd}>
          + Add
        </button>
      </div>
      <For each={CONNECTION_GROUPS.filter((type) => group(type).length > 0)}>
        {(type) => (
          <div role="group" aria-label={CONNECTION_GROUP_LABELS[type]}>
            <div class="my-connections__type">
              <span>{CONNECTION_GROUP_LABELS[type]}</span>
              <span title="Over the last 30 days">
                {props.usageLoading ? '' : usageSummary(usageOf(group(type)))}
              </span>
            </div>
            <For each={group(type)}>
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
                    <Show
                      when={problem()}
                      fallback={
                        <span class="my-connections__usage">
                          {props.usageLoading ? '' : usageSummary(usageOf([connection]))}
                        </span>
                      }
                    >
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
