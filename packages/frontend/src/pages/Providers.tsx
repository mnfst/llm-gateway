import { Title } from '@solidjs/meta';
import { A } from '@solidjs/router';
import { For, Show, createMemo, type Component } from 'solid-js';
import ActionMenu from '../components/ActionMenu.jsx';
import ErrorState from '../components/ErrorState.jsx';
import ChooseModelsPanel from '../components/store/ChooseModelsPanel.jsx';
import ConnectPanel from '../components/store/ConnectPanel.jsx';
import RemoveConnectionPanel from '../components/store/RemoveConnectionPanel.jsx';
import PayTag from '../components/store/PayTag.jsx';
import ProviderLogo from '../components/store/ProviderLogo.jsx';
import { problemText, providerChoices, type Connection } from '../services/connections.js';
import { usePanel } from '../services/panel.js';
import {
  addWays,
  connectionState,
  groupByProvider,
  modelsOn,
  PAID_BY,
  repairAction,
  spentText,
  type ProviderGroup,
} from '../services/provider-groups.js';
import { createStoreData } from '../services/store-data.js';
import '../styles/action-menu.css';
import '../styles/store.css';
import '../styles/providers-page.css';

/** The providers of the account, each with the keys and subscriptions it is connected by. */
const Providers: Component = () => {
  const store = createStoreData();
  const panel = usePanel();
  const groups = createMemo(() => groupByProvider(store.connections()));
  const choices = createMemo(() => providerChoices(store.connections(), store.selfHosted()));

  const rows = createMemo(() =>
    groups().flatMap((group) => group.connections.map((connection) => ({ group, connection }))),
  );
  const actions = (group: ProviderGroup, connection: Connection) => {
    const repair = repairAction(connection);
    return [
      ...(connection.active && connection.modelCount > 0
        ? [{ label: 'Choose models', onClick: () => panel.show('models', connection.id) }]
        : []),
      { label: repair.label, onClick: () => panel.show(repair.kind, repair.id) },
      ...addWays(group, choices()).map((way) => ({
        label: way.label,
        onClick: () => panel.show('connect', `${way.authType}:${group.provider}`),
      })),
      { label: 'Remove', danger: true, onClick: () => panel.show('remove', connection.id) },
    ];
  };

  return (
    <div class="container--full providers-page">
      <Title>Providers | Manifest</Title>
      <div class="page-header">
        <div>
          <h1>Providers</h1>
          <span class="breadcrumb">
            The providers you are connected to, and the keys and subscriptions you use for each.
          </span>
        </div>
        <button type="button" class="btn btn--primary btn--sm" onClick={() => panel.show('add')}>
          Add a provider
        </button>
      </div>
      <Show
        when={!store.models.error}
        fallback={
          <ErrorState
            title="The providers could not be loaded"
            error={store.models.error}
            onRetry={store.retry}
          />
        }
      >
        <Show when={rows().length > 0}>
          <div class="panel providers-page__table">
            <table class="data-table">
              <thead>
                <tr>
                  <th>Provider</th>
                  <th>Connection name</th>
                  <th>Paid by</th>
                  <th>Status</th>
                  <th>Models</th>
                  <th>Last 30 days</th>
                  <th aria-label="Actions" />
                </tr>
              </thead>
              <tbody>
                <For each={rows()}>
                  {({ group, connection }) => {
                    const usage = () => store.usageByConnection().get(connection.id);
                    const state = () => connectionState(connection, usage());
                    return (
                      <tr>
                        <td>
                          <A
                            class="providers-page__name"
                            href={`/models/connections/${connection.id}`}
                          >
                            <ProviderLogo id={group.logoId} name={group.name} size={20} />
                            {group.name}
                          </A>
                        </td>
                        <td>{connection.label}</td>
                        <td>
                          <PayTag type={connection.authType} label={PAID_BY[connection.authType]} />
                        </td>
                        <td>
                          <span
                            class="providers-page__state"
                            classList={{
                              'providers-page__state--problem': state().problem !== null,
                            }}
                            title={
                              state().problem
                                ? problemText(state().problem!, connection)
                                : undefined
                            }
                          >
                            {state().label}
                          </span>
                        </td>
                        <td>{modelsOn(connection)}</td>
                        <td>{spentText(usage(), store.usageLoading())}</td>
                        <td class="providers-page__actions">
                          <ActionMenu
                            ariaLabel={`Actions for ${group.name} · ${connection.label}`}
                            items={actions(group, connection)}
                          />
                        </td>
                      </tr>
                    );
                  }}
                </For>
              </tbody>
            </table>
          </div>
        </Show>
        <Show when={store.connections().length === 0 && !store.loadingConnections()}>
          <div class="empty-state">
            <div class="empty-state__title">No provider connected yet</div>
            <p>Connect one with an API key, a subscription or a local server.</p>
            <button
              type="button"
              class="btn btn--primary btn--sm"
              onClick={() => panel.show('add')}
            >
              Add a provider
            </button>
          </div>
        </Show>
      </Show>
      <ConnectPanel panel={panel} store={store} />
      <ChooseModelsPanel panel={panel} store={store} />
      <RemoveConnectionPanel panel={panel} store={store} onRemoved={store.reload} />
    </div>
  );
};

export default Providers;
