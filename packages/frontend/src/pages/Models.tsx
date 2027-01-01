import { Title } from '@solidjs/meta';
import { A, useNavigate, useSearchParams } from '@solidjs/router';
import {
  createMemo,
  createResource,
  createSignal,
  For,
  Match,
  Show,
  Switch,
  type Component,
} from 'solid-js';
import type { AuthType, ModelOfferRow } from 'manifest-shared';
import ErrorState from '../components/ErrorState.jsx';
import ChooseModelsPanel from '../components/store/ChooseModelsPanel.jsx';
import RemoveConnectionPanel from '../components/store/RemoveConnectionPanel.jsx';
import ConnectionBand from '../components/store/ConnectionBand.jsx';
import ReplaceModelPanel from '../components/store/ReplaceModelPanel.jsx';
import RouteModelPanel from '../components/store/RouteModelPanel.jsx';
import ShareModelsPanel from '../components/store/ShareModelsPanel.jsx';
import ConnectPanel from '../components/store/ConnectPanel.jsx';
import ModelPanel from '../components/store/ModelPanel.jsx';
import ModelTable, { ModelTableSkeleton } from '../components/store/ModelTable.jsx';
import ProviderLogo from '../components/store/ProviderLogo.jsx';
import StoreFilters, { ActiveFilters } from '../components/store/StoreFilters.jsx';
import { connectionTitle, findConnections, type Connection } from '../services/connections.js';
import { getModelUses } from '../services/api/store.js';
import { createListView } from '../services/list-view.js';
import { turnOffOffer, turnOnOffer } from '../services/offer-switch.js';
import { usePanel } from '../services/panel.js';
import { repairAction } from '../services/provider-groups.js';
import { createStoreData } from '../services/store-data.js';
import { filterLines, sortRows } from '../services/store-rows.js';
import {
  countStoreFilters,
  queryList,
  readStoreFilter,
  readStoreSort,
  writeStoreSort,
  STORE_FILTER_PARAMS,
  type StoreFilterParam,
  type StoreSort,
  usageSummary,
} from '../services/store-view.js';
import { keysUsing, modelView, servedBy } from '../services/model-product.js';
import CatalogUpdateButton from '../components/CatalogUpdateButton.jsx';
import '../styles/store.css';

const ROWS_WHILE_LOADING = 8;

/** What the empty list says when nothing is connected the way the filter asks. */
const NO_PROVIDER_TITLES: Record<AuthType, string> = {
  api_key: 'No pay per use provider yet',
  subscription: 'No subscription yet',
  local: 'No local provider yet',
};

/**
 * The models of the account (`/models`): the lines of the providers it is
 * connected to, on or off, so a model turned off stays there to be turned on again. With `catalog`, the model catalog (`/models/catalog`): every
 * model Manifest can serve, where a model is got from a provider.
 */
const Models: Component<{ catalog?: boolean }> = (props) => {
  const [query, setQuery] = useSearchParams();
  const navigate = useNavigate();
  const [filtersOpen, setFiltersOpen] = createSignal(false);
  const store = createStoreData();
  const { models, all, connections, usageByConnection, usageLoading } = store;
  const panel = usePanel();
  const listView = createListView({ list: 'models', keys: () => [] });

  const filter = createMemo(() => readStoreFilter(query));
  const sort = () => readStoreSort(query);
  /** The models of the account: each model with the offers a connection serves, on or off. */
  const mine = createMemo(() =>
    all()
      .map((item) => ({
        ...item,
        offers: item.offers.filter((offer) => offer.connections.length > 0),
      }))
      .filter((item) => item.offers.length > 0),
  );
  /** What the page lists before any filter. */
  const listed = () => (props.catalog ? all() : mine());
  const matching = createMemo(() => filterLines(listed(), filter()));
  /** How many more lines the same filters find in the model catalog. */
  const moreInCatalog = () =>
    props.catalog ? 0 : filterLines(all(), filter()).length - matching().length;
  /** The model catalog, with the search and the filters of this page. */
  const catalogHref = () => {
    const kept = new URLSearchParams();
    for (const param of ['q', ...STORE_FILTER_PARAMS]) {
      for (const value of queryList(query[param])) kept.append(param, value);
    }
    const search = kept.toString();
    return search ? `/models/catalog?${search}` : '/models/catalog';
  };
  const usageRows = (row: ModelOfferRow) =>
    store.usageOf(row.item.id).filter((use) => servedBy(row.offer, use.provider, use.auth_type));
  /** Every use of a model by a key, read once for the whole list. */
  const [uses] = createResource(() => getModelUses({}).catch(() => undefined));
  const shown = createMemo(() => sortRows(matching(), sort(), usageRows));
  const get = ({ offer }: ModelOfferRow) =>
    panel.show('get', `${offer.auth_type}:${offer.provider}:${offer.model}`);
  const flip = async ({ item, offer }: ModelOfferRow, on: boolean) => {
    const done = on
      ? (await turnOnOffer(item, offer, panel), true)
      : await turnOffOffer(item, offer, (view) => panel.show('models', view));
    if (done) store.reload();
  };

  const change = (params: Record<string, string | string[] | undefined>) =>
    setQuery(params, { replace: true, scroll: false });
  const changeFilter = (param: StoreFilterParam, values: string[]) => change({ [param]: values });
  const clearFilters = () =>
    change(Object.fromEntries(STORE_FILTER_PARAMS.map((param) => [param, undefined])));
  const clearEverything = () => {
    clearFilters();
    change({ q: undefined });
  };
  const changeSort = (next: StoreSort) => change({ sort: writeStoreSort(next) });

  const filterCount = () => countStoreFilters(query);
  const connection = () => {
    const [id] = queryList(query['connection']);
    return connections().find((candidate) => candidate.id === id);
  };
  /** The connections the filters point at: the one of the address, and those of a ticked provider. */
  const picked = createMemo(() => {
    const providers = filter().providers ?? [];
    return connections().filter(
      (candidate) => candidate.id === connection()?.id || providers.includes(candidate.provider),
    );
  });
  const connected = createMemo(() => new Set(connections().map((c) => c.provider)));
  /** How many connections each provider has. */
  const connectionCounts = createMemo(() => {
    const counts = new Map<string, number>();
    for (const { provider } of connections()) counts.set(provider, (counts.get(provider) ?? 0) + 1);
    return counts;
  });
  /** Closing a card takes off the filter that brought it. */
  const close = (closed: Connection) => {
    if (closed.id === connection()?.id) changeFilter('connection', []);
    changeFilter(
      'provider',
      (filter().providers ?? []).filter((provider) => provider !== closed.provider),
    );
  };
  const found = () => (connection() ? [] : findConnections(connections(), filter().search ?? ''));
  const repair = (picked: Connection) => {
    const { kind, id } = repairAction(picked);
    panel.show(kind, id);
  };
  const narrowed = () => filterCount() > 0 || !!filter().search;

  /**
   * The ways to pay ticked in the filters that no connection of the account has:
   * the list is then empty because nothing is connected that way, not because of a name.
   */
  const missingWays = createMemo(() => {
    if (props.catalog) return [];
    const ticked = filter().authTypes ?? [];
    const has = (type: AuthType) => connections().some((c) => c.authType === type);
    return ticked.length > 0 && !ticked.some(has) ? ticked : [];
  });

  const Empty: Component = () => (
    <div class="empty-state store-page__empty">
      <Switch>
        <Match when={!props.catalog && connections().length === 0 && !narrowed()}>
          <div class="empty-state__title">No provider connected yet</div>
          <p>Connect a provider to use its models.</p>
          <div class="store-page__empty-actions">
            <button
              type="button"
              class="btn btn--primary btn--sm"
              onClick={() => panel.show('add')}
            >
              Add a provider
            </button>
            <A class="btn btn--outline btn--sm" href="/models/catalog">
              Browse the model catalog
            </A>
          </div>
        </Match>
        <Match when={missingWays().length > 0}>
          <div class="empty-state__title">{NO_PROVIDER_TITLES[missingWays()[0]!]}</div>
          <p>Connect one to use its models.</p>
          <div class="store-page__empty-actions">
            <button
              type="button"
              class="btn btn--primary btn--sm"
              onClick={() =>
                missingWays().length === 1
                  ? panel.show('add', missingWays()[0]!)
                  : panel.show('add')
              }
            >
              Add a provider
            </button>
            <button type="button" class="btn btn--outline btn--sm" onClick={clearEverything}>
              Clear filters
            </button>
          </div>
        </Match>
        <Match when={!narrowed()}>
          <div class="empty-state__title">No model yet</div>
          <p>Your providers list no model. Get one from the model catalog.</p>
          <div class="store-page__empty-actions">
            <A class="btn btn--primary btn--sm" href="/providers">
              Go to Providers
            </A>
            <A class="btn btn--outline btn--sm" href="/models/catalog">
              Browse the model catalog
            </A>
          </div>
        </Match>
        <Match when={true}>
          <div class="empty-state__title">No model matches</div>
          <p>
            {moreInCatalog() > 0
              ? `None of your models does. The model catalog has ${moreInCatalog()}.`
              : 'Try another name, or fewer filters.'}
          </p>
          <div class="store-page__empty-actions">
            <Show when={moreInCatalog() > 0}>
              <button
                type="button"
                class="btn btn--primary btn--sm"
                onClick={() => navigate(catalogHref())}
              >
                See them in the model catalog
              </button>
            </Show>
            <button type="button" class="btn btn--outline btn--sm" onClick={clearEverything}>
              Clear filters
            </button>
          </div>
        </Match>
      </Switch>
    </div>
  );

  return (
    <div class="container--full store-page">
      <Title>{props.catalog ? 'Model catalog | Manifest' : 'Models | Manifest'}</Title>
      <div class="page-header">
        <div>
          <Show when={props.catalog}>
            <A class="store-page__back" href="/models">
              ← Models
            </A>
          </Show>
          <h1>{props.catalog ? 'Model catalog' : 'Models'}</h1>
          <span class="breadcrumb">
            {props.catalog
              ? 'Every model Manifest can serve. Get one to add it to your models.'
              : 'The models of the providers you are connected to.'}
          </span>
        </div>
        <div class="store-page__actions">
          <CatalogUpdateButton onUpdated={store.reload} />
          <Show when={!props.catalog}>
            <A class="btn btn--outline btn--sm" href="/models/catalog">
              Browse the model catalog
            </A>
          </Show>
          <button type="button" class="btn btn--primary btn--sm" onClick={() => panel.show('add')}>
            Add models
          </button>
        </div>
      </div>

      <Show
        when={!models.error}
        fallback={
          <ErrorState
            title="The models could not be loaded"
            error={models.error}
            onRetry={store.retry}
          />
        }
      >
        <div class="store-page__body">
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
              items={listed()}
              query={query}
              onChange={changeFilter}
              showLocal={store.selfHosted()}
              connected={connected()}
              connectionCounts={props.catalog ? undefined : connectionCounts()}
            />
          </aside>
          <div class="store-page__list">
            <div class="store-page__toolbar">
              <span class="store-page__total">
                {matching().length === 1 ? '1 model' : `${matching().length} models`}
              </span>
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
            <ActiveFilters
              items={listed()}
              query={query}
              onChange={changeFilter}
              connectionName={(id) => {
                const named = connections().find((candidate) => candidate.id === id);
                return named && connectionTitle(named, connections());
              }}
              onCatalog={() => navigate(catalogHref())}
              moreInCatalog={moreInCatalog()}
            />
            <For each={picked()}>
              {(one) => (
                <ConnectionBand
                  connection={one}
                  usage={usageByConnection().get(one.id)}
                  usageLoading={usageLoading()}
                  onRepair={() => repair(one)}
                  onChooseModels={() => panel.show('models', one.id)}
                  onChanged={store.reload}
                  onRemove={() => panel.show('remove', one.id)}
                  onClose={() => close(one)}
                />
              )}
            </For>
            <Show when={found().length > 0}>
              <div class="store-page__found" role="group" aria-label="Your connections">
                <span>Your connections</span>
                <For each={found()}>
                  {(match) => (
                    <button
                      type="button"
                      class="btn btn--outline btn--sm"
                      onClick={() => change({ provider: [match.provider], q: undefined })}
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
                  rows={shown()}
                  listView={listView}
                  sort={sort()}
                  onSort={changeSort}
                  opened={panel.view()?.kind === 'model' ? panel.view()!.id : undefined}
                  onOpen={(row) => panel.show('model', modelView(row.item.id, row.offer))}
                  usageOf={(row) => usageSummary(usageRows(row))}
                  keysOf={(row) => keysUsing(row, uses())}
                  onGet={get}
                  onSwitch={flip}
                  resetKey={JSON.stringify([sort(), filter()])}
                />
              </Show>
            </Show>
          </div>
        </div>
      </Show>
      <ModelPanel store={store} panel={panel} />
      <ConnectPanel panel={panel} store={store} addTitle="Add models" />
      <ChooseModelsPanel panel={panel} store={store} />
      <RemoveConnectionPanel
        panel={panel}
        store={store}
        onRemoved={() => {
          changeFilter('connection', []);
          store.reload();
        }}
      />
      <ShareModelsPanel panel={panel} store={store} />
      <ReplaceModelPanel panel={panel} onReplaced={store.reload} />
      <RouteModelPanel panel={panel} store={store} />
    </div>
  );
};

export default Models;
