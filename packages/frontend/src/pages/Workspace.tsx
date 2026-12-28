import {
  createResource,
  createSignal,
  createEffect,
  createMemo,
  Show,
  For,
  Switch,
  Match,
  type Component,
  type JSX,
} from 'solid-js';
import { A, useNavigate, useSearchParams } from '@solidjs/router';
import { Title, Meta } from '@solidjs/meta';
import ErrorState from '../components/ErrorState.jsx';
import TagFilterProblem from '../components/TagFilterProblem.jsx';
import ActionMenu from '../components/ActionMenu.jsx';
import AddAgentModal from '../components/AddAgentModal.jsx';
import DuplicateAgentModal from '../components/DuplicateAgentModal.jsx';
import BulkTagsModal, { type BulkTagsMode } from '../components/BulkTagsModal.jsx';
import { TagChips } from '../components/TagChip.jsx';
import { AddColumnHeader, ColumnFilters, ColumnHeader } from '../components/ListViewControls.jsx';
import { createListView } from '../services/list-view.js';
import {
  keyFilterValues,
  keyMatchesFilters,
  platformLabel,
  tagNameOfColumn,
  PLATFORM_COLUMN_ID,
} from '../services/list-view-model.js';
import {
  clearTagFiltersPatch,
  readTagFilterState,
  tagFilterSearchPatch,
  tagPagePath,
} from '../services/tag-filters.js';
import { getAgents, deleteAgent } from '../services/api.js';
import { toast } from '../services/toast-store.js';
import { formatCost, formatNumber, formatTime } from '../services/formatters.js';
import LimitModelsPanel from '../components/store/LimitModelsPanel.jsx';
import { usePanel } from '../services/panel.js';
import Sparkline from '../components/Sparkline.jsx';
import { PlusIcon } from '../components/icons.jsx';
import { agentPing, analyticsPing } from '../services/sse.js';
import { type TagFilters, type Tags } from 'manifest-shared';
import { keyIcon } from '../services/key-icon.js';
import '../styles/tags.css';

interface Agent {
  agent_name: string;
  display_name?: string;
  agent_category?: string | null;
  agent_platform?: string | null;
  tags?: Tags;
  /** How many models it is limited to; null when it may use every active one. */
  model_limit?: number | null;
  message_count: number;
  last_active: string;
  total_cost: number;
  total_tokens: number;
  sparkline: number[];
}

interface AgentsData {
  agents: Agent[];
}

const DuplicateIcon: Component = () => (
  <svg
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
    <rect x="9" y="9" width="13" height="13" rx="2" ry="2" />
    <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
  </svg>
);

const LimitIcon: Component = () => (
  <svg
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
    <path d="M3 6h18M7 12h10M10 18h4" />
  </svg>
);

/** Shown next to the name of a key that may not use every model. */
const LimitBadge: Component<{ limit: number | null | undefined }> = (props) => (
  <Show when={props.limit != null}>
    <span class="key-limit-badge">
      {props.limit === 0 ? 'No model' : props.limit === 1 ? '1 model' : `${props.limit} models`}
    </span>
  </Show>
);

const DeleteIcon: Component = () => (
  <svg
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
    <path d="M3 6h18" />
    <path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
    <path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" />
  </svg>
);

/** The built-in columns of the Keys list; tag and platform columns join them per account. */
type HarnessView = 'grid' | 'table';
const VIEW_STORAGE_KEY = 'manifest_harness_view';

/** The list (table) unless the user chose the grid: a list scans faster with many keys. */
function readStoredView(): HarnessView {
  try {
    return localStorage.getItem(VIEW_STORAGE_KEY) === 'grid' ? 'grid' : 'table';
  } catch {
    return 'table';
  }
}

const Workspace: Component = () => {
  const [data, { refetch }] = createResource(
    () => ({ _agentPing: agentPing(), _analyticsPing: analyticsPing() }),
    () => getAgents() as Promise<AgentsData>,
  );
  const panel = usePanel();
  const limitModels = (names: readonly string[]) => panel.show('limit', names.join(','));
  const [modalOpen, setModalOpen] = createSignal(false);
  const [view, setView] = createSignal<HarnessView>(readStoredView());
  const switchView = (next: HarnessView) => {
    setView(next);
    try {
      localStorage.setItem(VIEW_STORAGE_KEY, next);
    } catch {
      /* storage unavailable */
    }
  };
  // Deep-link support: visiting /keys?add=true auto-opens the connect modal so
  // onboarding surfaces can route a user straight into creating an agent. We
  // clear the param so a refresh or back-navigation doesn't re-trigger it.
  const [searchParams, setSearchParams] = useSearchParams();
  const navigate = useNavigate();
  // React to the deep-link on every navigation, not just initial mount: opening
  // /keys?add=true while Workspace is already mounted still opens the modal. We
  // clear the param (replace) so a refresh or back-nav doesn't re-trigger it.
  createEffect(() => {
    if (searchParams.add === 'true') {
      setModalOpen(true);
      setSearchParams({ add: undefined }, { replace: true });
    }
  });
  const [duplicateSource, setDuplicateSource] = createSignal<string | null>(null);

  // A refresh (every ping) keeps the keys on screen: swapping the table for the
  // skeleton would close an open menu or filter every time.
  const firstLoad = () => data.state === 'unresolved' || data.state === 'pending';
  const loadedData = () =>
    data.state === 'ready' || data.state === 'refreshing' ? data.latest : undefined;
  const allAgents = (): Agent[] => loadedData()?.agents ?? [];
  // The columns of the table, saved for the account: tag names can be columns.
  const listView = createListView({ list: 'keys', keys: allAgents });
  // The filters live in the URL as `tag.<name>=<value>`, like on the Requests log.
  // An invalid filter (a hand-edited link, too many values) filters nothing:
  // the list says so instead of showing every key as if the filter held.
  const tagFilterState = createMemo(() => readTagFilterState({ ...searchParams }));
  const tagFilters = (): TagFilters => tagFilterState().tagFilters;
  const columnIds = createMemo(() => listView.view().map((column) => column.id));
  const setTagFilters = (next: TagFilters) =>
    setSearchParams(tagFilterSearchPatch(tagFilters(), next), { replace: true });
  const clearTagFilters = () =>
    setSearchParams(clearTagFiltersPatch({ ...searchParams }), { replace: true });
  const hasFilters = () => Object.keys(tagFilters()).length > 0;
  // An invalid filter shows no key (and so selects none): the list is replaced
  // by the sentence that says what is wrong.
  const agents = createMemo(() =>
    tagFilterState().error
      ? []
      : allAgents().filter((agent) => keyMatchesFilters(agent, tagFilters())),
  );

  const keyCell = (agent: Agent): JSX.Element => (
    <>
      <A href={`/keys/${encodeURIComponent(agent.agent_name)}`} class="workspace-table__name">
        <img
          src={keyIcon(agent.agent_platform, agent.agent_category)}
          alt=""
          width="16"
          height="16"
          class="platform-icon workspace-table__icon"
        />
        {agent.display_name ?? agent.agent_name}
      </A>
      <LimitBadge limit={agent.model_limit} />
    </>
  );
  /** The value a key carries for a tag column, linked to the tag's page. */
  const tagValueCell = (agent: Agent, name: string): JSX.Element => (
    <Show when={agent.tags?.[name]} fallback={'\u2014'}>
      {(value) => (
        <A href={tagPagePath(name, value())} class="list-view-tag-value">
          {value()}
        </A>
      )}
    </Show>
  );
  const cell = (agent: Agent, id: string): JSX.Element => (
    <Switch fallback={tagValueCell(agent, tagNameOfColumn(id) ?? '')}>
      <Match when={id === 'key'}>{keyCell(agent)}</Match>
      <Match when={id === PLATFORM_COLUMN_ID}>
        {agent.agent_platform ? platformLabel(agent.agent_platform) : '\u2014'}
      </Match>
      <Match when={id === 'requests'}>{formatNumber(agent.message_count)}</Match>
      <Match when={id === 'tokens'}>{formatNumber(agent.total_tokens)}</Match>
      <Match when={id === 'cost'}>{formatCost(agent.total_cost) ?? '\u2014'}</Match>
      <Match when={id === 'last_active'}>
        {agent.last_active ? formatTime(agent.last_active) : '\u2014'}
      </Match>
    </Switch>
  );

  // Selected keys, by name, for the bulk tag actions. A key that left the
  // list (deleted, renamed) drops out of the selection on the next load.
  const [selected, setSelected] = createSignal<string[]>([]);
  const [bulkMode, setBulkMode] = createSignal<BulkTagsMode | null>(null);
  // "Select all" covers the keys the filters leave in the list.
  const visibleNames = () => agents().map((a) => a.agent_name);
  // The selection only holds keys the list shows: a key that left it (deleted,
  // renamed, or hidden by a filter) drops out, so the count and the bulk tag
  // actions cover exactly the rows on screen. Only a finished load prunes it.
  createEffect(() => {
    if (data.state !== 'ready') return;
    const present = new Set(visibleNames());
    setSelected((current) => {
      const kept = current.filter((name) => present.has(name));
      return kept.length === current.length ? current : kept;
    });
  });
  const isSelected = (name: string) => selected().includes(name);
  const toggleSelected = (name: string) =>
    setSelected((current) =>
      current.includes(name) ? current.filter((n) => n !== name) : [...current, name],
    );
  /**
   * While some keys are selected, a plain click on a card toggles it instead of
   * opening the key, so picking many keys never lands on a detail page. A
   * Ctrl/Cmd/Shift click, a middle click or Enter on the focused card (a click
   * with no pointer, `detail === 0`) still opens it as a link; keyboard users
   * toggle with Space on the checkbox.
   */
  const selectInsteadOfOpen = (e: MouseEvent, name: string) => {
    if (selected().length === 0 || e.button !== 0 || e.detail === 0) return;
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    toggleSelected(name);
  };
  const allSelected = () =>
    visibleNames().length > 0 && visibleNames().every((name) => selected().includes(name));
  const toggleAll = () => setSelected(allSelected() ? [] : visibleNames());
  const finishBulk = async () => {
    setBulkMode(null);
    setSelected([]);
    await refetch();
  };
  // Shared by the grid card menu and the table row menu so both views stay in sync.
  const harnessActionItems = (agentName: string) => [
    {
      label: 'Duplicate',
      icon: <DuplicateIcon />,
      onClick: () => setDuplicateSource(agentName),
    },
    { label: 'Limit models', icon: <LimitIcon />, onClick: () => limitModels([agentName]) },
    {
      label: 'Delete',
      danger: true,
      icon: <DeleteIcon />,
      onClick: () => {
        setDeleteTarget(agentName);
        setDeleteConfirmName('');
      },
    },
  ];
  const [deleteTarget, setDeleteTarget] = createSignal<string | null>(null);
  const [deleteConfirmName, setDeleteConfirmName] = createSignal('');
  const [deleting, setDeleting] = createSignal(false);

  const closeDeleteModal = () => {
    setDeleteTarget(null);
    setDeleteConfirmName('');
  };

  const handleDelete = async () => {
    const target = deleteTarget();
    if (!target || deleteConfirmName() !== target) return;
    setDeleting(true);
    try {
      await deleteAgent(target);
      toast.success(`Key "${target}" deleted`);
      closeDeleteModal();
      await refetch();
    } catch {
      // error toast handled by fetchMutate
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div class="container--lg">
      <Title>Keys - Manifest</Title>
      <Meta
        name="description"
        content="View and manage all your keys. Monitor usage, requests, and costs."
      />
      <div class="page-header">
        <div>
          <h1>Keys</h1>
          <span class="breadcrumb">View and manage all your keys</span>
        </div>
        <div class="header-controls">
          <div class="panel__tabs" role="group" aria-label="Key list layout">
            <button
              type="button"
              class="panel__tab"
              classList={{ 'panel__tab--active': view() === 'grid' }}
              aria-pressed={view() === 'grid'}
              aria-label="Grid view"
              title="Grid view"
              onClick={() => switchView('grid')}
            >
              <svg
                width="16"
                height="16"
                viewBox="0 0 24 24"
                fill="currentColor"
                aria-hidden="true"
              >
                <path d="M4 4h7v7H4zm9 0h7v7h-7zM4 13h7v7H4zm9 0h7v7h-7z" />
              </svg>
            </button>
            <button
              type="button"
              class="panel__tab"
              classList={{ 'panel__tab--active': view() === 'table' }}
              aria-pressed={view() === 'table'}
              aria-label="Table view"
              title="Table view"
              onClick={() => switchView('table')}
            >
              <svg
                width="16"
                height="16"
                viewBox="0 0 24 24"
                fill="currentColor"
                aria-hidden="true"
              >
                <path d="M4 5h16v3H4zm0 5.5h16v3H4zM4 16h16v3H4z" />
              </svg>
            </button>
          </div>
          <button class="btn btn--primary btn--sm" onClick={() => setModalOpen(true)}>
            <PlusIcon size={14} />
            New key
          </button>
        </div>
      </div>

      <Show
        when={!firstLoad() && listView.ready()}
        fallback={
          <Show
            when={view() === 'grid'}
            fallback={
              <div class="panel" style="padding: 0;">
                <table class="data-table" style="width: 100%;">
                  <thead>
                    <tr>
                      <th class="workspace-table__select" aria-label="Select" />
                      <th>Key</th>
                      <th>Requests</th>
                      <th>Tokens</th>
                      <th>Cost</th>
                      <th>Last active</th>
                      <th aria-label="Actions" />
                    </tr>
                  </thead>
                  <tbody>
                    <For each={[1, 2, 3, 4, 5]}>
                      {() => (
                        <tr>
                          <td class="workspace-table__select" />
                          <td>
                            <div class="skeleton skeleton--text" style="width: 40%;" />
                          </td>
                          <td>
                            <div class="skeleton skeleton--text" style="width: 60%;" />
                          </td>
                          <td>
                            <div class="skeleton skeleton--text" style="width: 60%;" />
                          </td>
                          <td>
                            <div class="skeleton skeleton--text" style="width: 50%;" />
                          </td>
                          <td>
                            <div class="skeleton skeleton--text" style="width: 70%;" />
                          </td>
                          <td class="workspace-table__actions">
                            <div
                              class="skeleton"
                              style="width: 20px; height: 20px; margin-left: auto;"
                            />
                          </td>
                        </tr>
                      )}
                    </For>
                  </tbody>
                </table>
              </div>
            }
          >
            <div class="agents-grid">
              <For each={[1, 2, 3, 4, 5, 6]}>
                {() => (
                  <div class="agent-card agent-card--skeleton">
                    <div class="skeleton skeleton--text" style="width: 60%; height: 20px;" />
                    <div style="display: flex; gap: 16px; margin-top: 12px;">
                      <div class="skeleton skeleton--text" style="width: 30%; height: 14px;" />
                      <div class="skeleton skeleton--text" style="width: 30%; height: 14px;" />
                    </div>
                    <div
                      class="skeleton skeleton--rect"
                      style="width: 100%; height: 50px; margin-top: 12px;"
                    />
                  </div>
                )}
              </For>
            </div>
          </Show>
        }
      >
        <Show when={!data.error} fallback={<ErrorState error={data.error} onRetry={refetch} />}>
          <Show when={allAgents().length > 0}>
            <div class="list-view-toolbar">
              <ColumnFilters
                listView={listView}
                filters={tagFilters()}
                onChange={setTagFilters}
                values={(name) => keyFilterValues(allAgents(), name)}
              />
              <Show when={hasFilters()}>
                <button type="button" class="btn btn--ghost btn--sm" onClick={clearTagFilters}>
                  Clear filters
                </button>
              </Show>
            </div>
          </Show>
          <Show when={selected().length > 0}>
            <div class="workspace-selection" role="toolbar" aria-label="Selected keys">
              <span class="workspace-selection__count">
                {selected().length} {selected().length === 1 ? 'key' : 'keys'} selected
              </span>
              <button
                type="button"
                class="btn btn--outline btn--sm"
                onClick={() => setBulkMode('add')}
              >
                Add tag
              </button>
              <button
                type="button"
                class="btn btn--outline btn--sm"
                onClick={() => setBulkMode('remove')}
              >
                Remove tag
              </button>
              <button
                type="button"
                class="btn btn--outline btn--sm"
                onClick={() => limitModels(selected())}
              >
                Limit models
              </button>
              <button type="button" class="btn btn--ghost btn--sm" onClick={() => setSelected([])}>
                Clear selection
              </button>
            </div>
          </Show>
          <Show
            when={loadedData()?.agents?.length}
            fallback={
              <div class="empty-state">
                <div class="empty-state__title">No keys yet</div>
                <p>
                  Create a key for an agent or an AI app to take control of your routing and your
                  costs.
                </p>
                <button
                  class="btn btn--primary btn--sm"
                  style="margin-top: var(--gap-md);"
                  onClick={() => setModalOpen(true)}
                >
                  Create your first key
                </button>
              </div>
            }
          >
            <Show
              when={!tagFilterState().error}
              fallback={
                <TagFilterProblem message={tagFilterState().error!} onClear={clearTagFilters} />
              }
            >
              <Show
                when={view() === 'grid'}
                fallback={
                  <div class="panel" style="padding: 0; overflow-x: auto;">
                    <table class="data-table" style="width: 100%;">
                      <thead>
                        <tr>
                          <th class="workspace-table__select">
                            <input
                              type="checkbox"
                              class="workspace-select"
                              aria-label="Select all keys"
                              checked={allSelected()}
                              onChange={toggleAll}
                            />
                          </th>
                          <For each={columnIds()}>
                            {(id) => <ColumnHeader listView={listView} columnId={id} />}
                          </For>
                          <AddColumnHeader listView={listView} />
                        </tr>
                      </thead>
                      <tbody>
                        <Show when={agents().length === 0}>
                          <tr>
                            <td colspan={columnIds().length + 2} class="list-view-empty">
                              No key matches these filters.
                            </td>
                          </tr>
                        </Show>
                        <For each={agents()}>
                          {(agent) => (
                            <tr>
                              <td class="workspace-table__select">
                                <label class="workspace-select-hit">
                                  <input
                                    type="checkbox"
                                    class="workspace-select"
                                    aria-label={`Select ${agent.display_name ?? agent.agent_name}`}
                                    checked={isSelected(agent.agent_name)}
                                    onChange={() => toggleSelected(agent.agent_name)}
                                  />
                                </label>
                              </td>
                              <For each={columnIds()}>{(id) => <td>{cell(agent, id)}</td>}</For>
                              <td class="workspace-table__actions">
                                <ActionMenu
                                  ariaLabel={`Actions for ${agent.agent_name}`}
                                  items={harnessActionItems(agent.agent_name)}
                                />
                              </td>
                            </tr>
                          )}
                        </For>
                      </tbody>
                    </table>
                  </div>
                }
              >
                <div class="agents-grid">
                  <Show when={agents().length === 0}>
                    <div class="list-view-empty">No key matches these filters.</div>
                  </Show>
                  <For each={agents()}>
                    {(agent) => (
                      <div class="agent-card-wrap">
                        <label class="workspace-select-hit agent-card__select">
                          <input
                            type="checkbox"
                            class="workspace-select"
                            aria-label={`Select ${agent.display_name ?? agent.agent_name}`}
                            checked={isSelected(agent.agent_name)}
                            onChange={() => toggleSelected(agent.agent_name)}
                          />
                        </label>
                        <A
                          href={`/keys/${encodeURIComponent(agent.agent_name)}`}
                          class="agent-card"
                          classList={{ 'agent-card--selected': isSelected(agent.agent_name) }}
                          onClick={(e) => selectInsteadOfOpen(e, agent.agent_name)}
                        >
                          <div class="agent-card__top">
                            <img
                              src={keyIcon(agent.agent_platform, agent.agent_category)}
                              alt=""
                              width="18"
                              height="18"
                              class="platform-icon agent-card__platform-icon"
                            />
                            <span class="agent-card__name">
                              {agent.display_name ?? agent.agent_name}
                            </span>
                            <LimitBadge limit={agent.model_limit} />
                          </div>
                          <TagChips
                            tags={agent.tags}
                            class="agent-card__tags"
                            onOpen={(path) => navigate(path)}
                            max={3}
                          />
                          <div class="agent-card__stats">
                            <div class="agent-card__stat">
                              <span class="agent-card__stat-label">Tokens</span>
                              <span class="agent-card__stat-value">
                                {formatNumber(agent.total_tokens)}
                              </span>
                            </div>
                            <div class="agent-card__stat">
                              <span class="agent-card__stat-label">Requests</span>
                              <span class="agent-card__stat-value">
                                {formatNumber(agent.message_count)}
                              </span>
                            </div>
                          </div>
                          <div class="agent-card__chart">
                            <Sparkline data={agent.sparkline} width={280} height={50} />
                          </div>
                        </A>
                        <ActionMenu
                          class="agent-card__menu"
                          ariaLabel={`Actions for ${agent.agent_name}`}
                          items={harnessActionItems(agent.agent_name)}
                        />
                      </div>
                    )}
                  </For>
                </div>
              </Show>
            </Show>
          </Show>
        </Show>
      </Show>

      <AddAgentModal open={modalOpen()} onClose={() => setModalOpen(false)} />
      <Show when={bulkMode()}>
        {(mode) => (
          <BulkTagsModal
            mode={mode()}
            agents={selected()}
            onClose={() => setBulkMode(null)}
            onDone={finishBulk}
          />
        )}
      </Show>
      <DuplicateAgentModal
        open={duplicateSource() !== null}
        sourceName={duplicateSource() ?? ''}
        onClose={() => setDuplicateSource(null)}
        onDuplicated={() => refetch()}
      />

      <Show when={deleteTarget()}>
        <div
          class="modal-overlay"
          onClick={(e) => {
            if (e.target === e.currentTarget) closeDeleteModal();
          }}
          onKeyDown={(e) => {
            if (e.key === 'Escape') closeDeleteModal();
          }}
        >
          <div
            class="modal-card"
            style="max-width: 440px;"
            role="dialog"
            aria-modal="true"
            aria-labelledby="workspace-delete-title"
            onClick={(e) => e.stopPropagation()}
          >
            <h3
              id="workspace-delete-title"
              style="margin: 0 0 var(--gap-md); font-size: var(--font-size-lg);"
            >
              Delete {deleteTarget()}
            </h3>
            <p style="font-size: var(--font-size-sm); color: hsl(var(--muted-foreground)); margin-bottom: var(--gap-md);">
              This will permanently delete the{' '}
              <strong style="color: hsl(var(--foreground));">{deleteTarget()}</strong> key and all
              its data. This action cannot be undone.
            </p>
            <label
              for="workspace-delete-confirm"
              style="display: block; font-size: var(--font-size-sm); color: hsl(var(--foreground)); margin-bottom: var(--gap-sm);"
            >
              To confirm, type <strong>"{deleteTarget()}"</strong> below
            </label>
            <input
              id="workspace-delete-confirm"
              class="modal-card__input modal-card__input--lg"
              type="text"
              value={deleteConfirmName()}
              onInput={(e) => setDeleteConfirmName(e.currentTarget.value)}
              placeholder={deleteTarget() ?? ''}
              style="margin-bottom: var(--gap-lg);"
            />
            <div class="modal-card__footer">
              <button
                type="button"
                class="btn btn--ghost btn--sm"
                onClick={closeDeleteModal}
                disabled={deleting()}
              >
                Cancel
              </button>
              <button
                type="button"
                class="btn btn--danger btn--sm"
                onClick={handleDelete}
                disabled={deleteConfirmName() !== deleteTarget() || deleting()}
              >
                {deleting() ? <span class="spinner" /> : 'Delete key'}
              </button>
            </div>
          </div>
        </div>
      </Show>
      <LimitModelsPanel
        panel={panel}
        onSaved={() => {
          setSelected([]);
          void refetch();
        }}
      />
    </div>
  );
};

export default Workspace;
