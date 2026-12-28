import { Title } from '@solidjs/meta';
import { useSearchParams } from '@solidjs/router';
import { createMemo, createResource, createSignal, For, Show, type Component } from 'solid-js';
import { filterModels } from 'manifest-shared';
import ErrorState from '../components/ErrorState.jsx';
import ConnectionBand from '../components/store/ConnectionBand.jsx';
import ConnectPanel from '../components/store/ConnectPanel.jsx';
import ModelTable, { ModelTableSkeleton } from '../components/store/ModelTable.jsx';
import MyConnections from '../components/store/MyConnections.jsx';
import ProviderLogo from '../components/store/ProviderLogo.jsx';
import StoreFilters from '../components/store/StoreFilters.jsx';
import { getProviders } from '../services/api/providers.js';
import { getStoreModels, getStoreUsage } from '../services/api/store.js';
import { connectionTitle, findConnections, listConnections } from '../services/connections.js';
import { usePanel } from '../services/panel.js';
import { createSafeResource } from '../services/safe-resource.js';
import { checkIsSelfHosted } from '../services/setup-status.js';
import { analyticsPing, routingPing } from '../services/sse.js';
import {
  countStoreFilters,
  queryList,
  readStoreFilter,
  readStoreSort,
  sortModels,
  STORE_FILTER_PARAMS,
  type StoreFilterParam,
  type StoreSort,
} from '../services/store-view.js';
import '../styles/store.css';

type Tab = 'active' | 'all';

const ROWS_WHILE_LOADING = 8;

/** Every model Manifest can serve, and the ones the account uses. */
const Models: Component = () => {
  const [query, setQuery] = useSearchParams();
  const [filtersOpen, setFiltersOpen] = createSignal(false);
  const [models, { refetch }] = createSafeResource(routingPing, () => getStoreModels());
  const [usage] = createSafeResource(analyticsPing, () => getStoreUsage());
  const [providers, { refetch: refetchProviders }] = createSafeResource(routingPing, () =>
    getProviders(),
  );
  const [selfHosted] = createResource(checkIsSelfHosted);

  // `latest` keeps the list on screen while a change elsewhere reloads it.
  const all = () => models.latest ?? [];
  const active = createMemo(() => all().filter((model) => model.active));
  /** Of one connection when the list is filtered on it, of all of them otherwise. */
  const usageByModel = createMemo(() => {
    const picked = queryList(query['connection']);
    return new Map(
      (usage.latest?.models ?? []).map((model) => [
        model.id,
        picked.length > 0
          ? model.usage.filter((row) => picked.includes(row.connection_id ?? ''))
          : model.usage,
      ]),
    );
  });
  const usageByConnection = createMemo(
    () => new Map((usage.latest?.connections ?? []).map((row) => [row.connection_id, row])),
  );
  const usageLoading = () => usage.loading && !usage.latest;
  // A cloud install cannot reach a server on the user's machine.
  const connections = createMemo(() =>
    listConnections(providers.latest?.providers ?? []).filter(
      (connection) => connection.authType !== 'local' || selfHosted() === true,
    ),
  );
  const panel = usePanel();

  /** An account that uses no model yet lands on the catalogue, not on an empty list. */
  const tab = (): Tab => {
    if (query['tab'] === 'all' || query['tab'] === 'active') return query['tab'];
    return active().length > 0 ? 'active' : 'all';
  };
  const filter = createMemo(() => readStoreFilter(query));
  const sort = () => readStoreSort(query);
  const matching = createMemo(() => ({
    all: filterModels(all(), filter()),
    active: filterModels(active(), filter()),
  }));
  const shown = createMemo(() => sortModels(matching()[tab()], sort(), usageByModel()));

  const change = (params: Record<string, string | string[] | undefined>) =>
    setQuery(params, { replace: true, scroll: false });
  const changeFilter = (param: StoreFilterParam, values: string[]) => change({ [param]: values });
  const clearFilters = () =>
    change(Object.fromEntries(STORE_FILTER_PARAMS.map((param) => [param, undefined])));
  const clearEverything = () => {
    clearFilters();
    change({ q: undefined });
  };
  const changeSort = (next: StoreSort) => change({ sort: next === 'name' ? undefined : next });

  const filterCount = () => countStoreFilters(query);
  const connection = () => {
    const [id] = queryList(query['connection']);
    return connections().find((candidate) => candidate.id === id);
  };
  const found = () => (connection() ? [] : findConnections(connections(), filter().search ?? ''));
  const reload = () => {
    void refetch();
    void refetchProviders();
  };
  const repair = () => {
    const picked = connection()!;
    if (picked.authType === 'api_key' && !picked.custom && picked.active) {
      panel.show('key', picked.id);
    } else {
      panel.show('connect', `${picked.authType}:${picked.provider}`);
    }
  };
  const narrowed = () => filterCount() > 0 || !!filter().search;

  const TabButton: Component<{ tab: Tab; label: string }> = (props) => (
    <button
      type="button"
      role="tab"
      class="panel__tab store-page__tab"
      classList={{ 'panel__tab--active': tab() === props.tab }}
      aria-selected={tab() === props.tab}
      onClick={() => change({ tab: props.tab })}
    >
      {props.label}
      <span class="store-page__count">{matching()[props.tab].length}</span>
    </button>
  );

  const Empty: Component = () => (
    <div class="empty-state store-page__empty">
      <Show
        when={narrowed()}
        fallback={
          <>
            <div class="empty-state__title">You use no model yet</div>
            <p>Pick one in All, then connect a provider that serves it.</p>
            <button
              type="button"
              class="btn btn--primary btn--sm"
              onClick={() => change({ tab: 'all' })}
            >
              See all models
            </button>
          </>
        }
      >
        <div class="empty-state__title">No model matches</div>
        <p>
          {tab() === 'active' && matching().all.length > 0
            ? `You do not use them yet: ${matching().all.length} in All.`
            : 'Try another name, or fewer filters.'}
        </p>
        <Show
          when={tab() === 'active' && matching().all.length > 0}
          fallback={
            <button type="button" class="btn btn--outline btn--sm" onClick={clearEverything}>
              Clear filters
            </button>
          }
        >
          <button
            type="button"
            class="btn btn--outline btn--sm"
            onClick={() => change({ tab: 'all' })}
          >
            See them in All
          </button>
        </Show>
      </Show>
    </div>
  );

  return (
    <div class="container--lg store-page">
      <Title>Models | Manifest</Title>
      <div class="page-header">
        <div>
          <h1>Models</h1>
          <span class="breadcrumb">Every model Manifest can serve, and the ones you use.</span>
        </div>
        <button type="button" class="btn btn--primary btn--sm" onClick={() => panel.show('add')}>
          + Add
        </button>
      </div>

      <Show
        when={!models.error}
        fallback={
          <ErrorState
            title="The models could not be loaded"
            error={models.error}
            onRetry={refetch}
          />
        }
      >
        <div class="store-page__toolbar">
          <div class="panel__tabs" role="tablist" aria-label="Models">
            <TabButton tab="active" label="Active" />
            <TabButton tab="all" label="All" />
          </div>
          <input
            type="search"
            class="store-page__search"
            placeholder="Search a model, a maker or a provider"
            aria-label="Search models"
            value={filter().search ?? ''}
            onInput={(event) => change({ q: event.currentTarget.value || undefined })}
          />
          <button
            type="button"
            class="btn btn--outline btn--sm store-page__filters-toggle"
            aria-expanded={filtersOpen()}
            aria-controls="store-filters"
            onClick={() => setFiltersOpen(!filtersOpen())}
          >
            {filterCount() > 0 ? `Filters (${filterCount()})` : 'Filters'}
          </button>
        </div>

        <div class="store-page__body">
          <div class="store-page__list">
            <Show when={connection()}>
              {(picked) => (
                <ConnectionBand
                  connection={picked()}
                  usage={usageByConnection().get(picked().id)}
                  usageLoading={usageLoading()}
                  onRepair={repair}
                  onChanged={reload}
                  onRemoved={() => {
                    changeFilter('connection', []);
                    reload();
                  }}
                  onClose={() => changeFilter('connection', [])}
                />
              )}
            </Show>
            <Show when={found().length > 0}>
              <div class="store-page__found" role="group" aria-label="Your connections">
                <span>Your connections</span>
                <For each={found()}>
                  {(match) => (
                    <button
                      type="button"
                      class="btn btn--outline btn--sm"
                      onClick={() => change({ connection: match.id, q: undefined })}
                    >
                      <ProviderLogo id={match.logoId} name={match.name} size={16} />
                      {connectionTitle(match, connections())}
                    </button>
                  )}
                </For>
              </div>
            </Show>
            <Show when={models.latest} fallback={<ModelTableSkeleton rows={ROWS_WHILE_LOADING} />}>
              <Show when={shown().length > 0} fallback={<Empty />}>
                <ModelTable
                  items={shown()}
                  usage={usageByModel()}
                  usageLoading={usageLoading()}
                  sort={sort()}
                  onSort={changeSort}
                  resetKey={JSON.stringify([tab(), sort(), filter()])}
                />
              </Show>
            </Show>
          </div>
          <aside
            id="store-filters"
            class="store-page__filters"
            classList={{ 'store-page__filters--open': filtersOpen() }}
            aria-label="Filters"
          >
            <div class="store-page__filters-head">
              <h2>Filters</h2>
              <Show when={filterCount() > 0}>
                <button type="button" class="btn btn--ghost btn--sm" onClick={clearFilters}>
                  Clear
                </button>
              </Show>
            </div>
            <StoreFilters
              items={all()}
              query={query}
              onChange={changeFilter}
              showLocal={selfHosted() === true}
            >
              <MyConnections
                connections={connections()}
                usage={usageByConnection()}
                usageLoading={usageLoading()}
                selected={connection()?.id}
                onSelect={(id) => changeFilter('connection', id ? [id] : [])}
                onAdd={() => panel.show('add')}
              />
            </StoreFilters>
          </aside>
        </div>
      </Show>
      <ConnectPanel
        panel={panel}
        connections={connections()}
        showLocal={selfHosted() === true}
        onChanged={reload}
      />
    </div>
  );
};

export default Models;
