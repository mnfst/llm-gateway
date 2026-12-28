import { createMemo, createResource, Show, type Component } from 'solid-js';
import { getConnectionModels, saveConnectionModels } from '../../services/api/store.js';
import { connectionTitle } from '../../services/connections.js';
import { announceModels } from '../../services/key-limits.js';
import { choiceRows, createModelChoice } from '../../services/model-choice.js';
import type { Panel } from '../../services/panel.js';
import type { StoreData } from '../../services/store-data.js';
import { createUnsavedGuard } from '../../services/unsaved-guard.js';
import SidePanel from '../ui/SidePanel.jsx';
import ChooseModels from './ChooseModels.jsx';

/** The address of this view: the connection, then the model it was made for. */
export function chooseModelsView(connectionId: string, model?: string): string {
  return model ? `${connectionId}:${model}` : connectionId;
}

/** The models of one connection, in the right panel: `?panel=models:<connection>[:<model>]`. */
const ChooseModelsPanel: Component<{ store: StoreData; panel: Panel }> = (props) => {
  const view = () => {
    const current = props.panel.view();
    if (current?.kind !== 'models') return null;
    const cut = current.id.indexOf(':');
    return cut < 0
      ? { connectionId: current.id, model: undefined }
      : { connectionId: current.id.slice(0, cut), model: current.id.slice(cut + 1) };
  };
  const [saved, { refetch }] = createResource(() => view()?.connectionId, getConnectionModels);
  const loaded = () => (saved.error || !view() ? undefined : saved());
  const rows = createMemo(() => {
    const current = loaded();
    return current ? choiceRows(current, props.store.all(), view()?.model) : [];
  });
  const choice = createMemo(() => {
    const current = loaded();
    return current && createModelChoice(current, rows);
  });
  const connection = () => props.store.connections().find(({ id }) => id === view()?.connectionId);
  const title = () => {
    const found = connection();
    return found ? `Models of ${connectionTitle(found, props.store.connections())}` : 'Models';
  };
  const asked = () => {
    const model = view()?.model;
    if (!model || !loaded()) return undefined;
    const row = rows().find(({ id }) => id === model);
    return !row || choice()!.isOn(model) ? { model, row } : undefined;
  };
  const dirty = () => choice()?.dirty() ?? false;

  const put = async (id: string, models: string[] | null) => {
    await saveConnectionModels(id, models);
    props.store.reload();
  };
  const save = async () => {
    const draft = choice()!;
    const before = loaded()!;
    try {
      await put(before.connection_id, draft.body());
    } catch {
      // The request already said why. The draft stays.
      return false;
    }
    const previous = before.all
      ? null
      : before.models.filter((model) => model.active).map((model) => model.id);
    const added = rows().filter((row) => draft.isOn(row.id) && !row.active);
    draft.settled();
    void announceModels({
      message: 'Models saved',
      itemId: added.find((row) => row.item)?.item?.id,
      share: { connectionId: before.connection_id, models: added.map((row) => row.id) },
      panel: props.panel,
      undo: () => void put(before.connection_id, previous).catch(() => undefined),
    });
    return true;
  };
  const guard = createUnsavedGuard({ dirty, save, discard: () => choice()?.discard() });
  /** Back to the model it started from, or to the list. */
  const leave = () =>
    view()?.model && props.panel.canGoBack() ? props.panel.back() : props.panel.close();
  const saveAndLeave = async () => {
    if (await save()) leave();
  };

  return (
    <SidePanel
      open={view() !== null}
      label={title()}
      title={title()}
      contentKey={view()?.connectionId}
      onClose={props.panel.close}
      onBack={props.panel.canGoBack() ? props.panel.back : undefined}
      guard={guard}
      footer={
        <Show
          when={dirty()}
          fallback={
            <button type="button" class="btn btn--primary btn--sm" onClick={leave}>
              Done
            </button>
          }
        >
          <span class="choose-models__change" role="status">
            +{choice()!.added()} added · −{choice()!.removed()} removed
          </span>
          <button
            type="button"
            class="btn btn--outline btn--sm"
            onClick={() => choice()!.discard()}
          >
            Discard
          </button>
          <button
            type="button"
            class="btn btn--primary btn--sm"
            onClick={() => void saveAndLeave()}
          >
            Save
          </button>
        </Show>
      }
    >
      <Show when={saved.error}>
        <p role="alert">
          The models could not be loaded.{' '}
          <button type="button" class="btn btn--outline btn--sm" onClick={() => void refetch()}>
            Retry
          </button>
        </p>
      </Show>
      <Show when={asked()}>
        {(wanted) => (
          <p class="choose-models__asked" role="status">
            {wanted().row
              ? `${wanted().row!.name} is active. Add other models if you need them.`
              : `This account does not have ${wanted().model}. Pick another model, or connect another account.`}
          </p>
        )}
      </Show>
      <Show
        when={choice()}
        fallback={
          <Show when={saved.loading}>
            <span class="skeleton skeleton--text" />
          </Show>
        }
      >
        {(current) => (
          <ChooseModels
            choice={current()}
            rows={rows()}
            connectionId={view()!.connectionId}
            providerName={connection()?.name ?? 'the provider'}
          />
        )}
      </Show>
    </SidePanel>
  );
};

export default ChooseModelsPanel;
