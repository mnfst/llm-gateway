import {
  createEffect,
  createMemo,
  createResource,
  createSignal,
  Show,
  type Component,
} from 'solid-js';
import { withModelsOff } from 'manifest-shared';
import {
  getConnectionModels,
  getModelUses,
  saveConnectionModels,
  undoReplace,
} from '../../services/api/store.js';
import { connectionTitle } from '../../services/connections.js';
import { announceModels } from '../../services/key-limits.js';
import { choiceRows, createModelChoice } from '../../services/model-choice.js';
import { createModelImpact, issuesLabel } from '../../services/model-impact.js';
import { TURN_OFF } from '../../services/offer-switch.js';
import type { Panel } from '../../services/panel.js';
import type { StoreData } from '../../services/store-data.js';
import { createUnsavedGuard } from '../../services/unsaved-guard.js';
import SidePanel from '../ui/SidePanel.jsx';
import ChooseModels from './ChooseModels.jsx';
import FixIssues, { ImpactWarning } from './FixIssues.jsx';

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
    const head = cut < 0 ? current.id : current.id.slice(0, cut);
    const turnOff = head.endsWith(TURN_OFF);
    return {
      connectionId: turnOff ? head.slice(0, -TURN_OFF.length) : head,
      model: cut < 0 ? undefined : current.id.slice(cut + 1),
      turnOff,
    };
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
    return !view()?.turnOff && (!row || choice()!.isOn(model)) ? { model, row } : undefined;
  };
  // Asked to turn one model off: the draft starts with it unticked, once.
  let unticked: string | undefined;
  createEffect(() => {
    const [current, wanted] = [choice(), view()];
    if (!current || !wanted?.turnOff || !wanted.model) return;
    const key = `${wanted.connectionId}:${wanted.model}`;
    const row = rows().find(({ id }) => id === wanted.model);
    if (unticked === key || !row) return;
    unticked = key;
    if (current.isOn(row.id)) current.toggle(row);
  });
  const dirty = () => choice()?.dirty() ?? false;

  // Every use of the account, to see what the draft takes away from a route.
  const [uses] = createResource(
    () => view()?.connectionId,
    () => getModelUses({}).catch(() => undefined),
  );
  const impact = createModelImpact(
    () => (uses.error ? undefined : uses()),
    () => {
      const [all, draft, id] = [uses.error ? undefined : uses(), choice(), view()?.connectionId];
      if (!all || !draft || !id || !draft.dirty()) return undefined;
      const listed = new Set(rows().map((row) => row.id));
      return withModelsOff(all, id, (model) => !listed.has(model) || draft.isOn(model));
    },
  );
  const [fixing, setFixing] = createSignal(false);

  const put = async (id: string, models: string[] | null, fix = {}) => {
    const result = await saveConnectionModels(id, models, fix);
    props.store.reload();
    return result;
  };
  const save = async () => {
    const draft = choice()!;
    const before = loaded()!;
    let replaced;
    try {
      replaced = await put(before.connection_id, draft.body(), impact.fix());
    } catch {
      // The request already said why. The draft stays.
      return false;
    }
    const previous = before.all
      ? null
      : before.models.filter((model) => model.active).map((model) => model.id);
    const added = rows().filter((row) => draft.isOn(row.id) && !row.active);
    draft.settled();
    impact.reset();
    setFixing(false);
    // The models come back first, then the routes go back to them.
    const undo = async () => {
      await put(before.connection_id, previous, { without_replacement: true });
      if (replaced?.undo) await undoReplace(replaced.undo);
    };
    void announceModels({
      message: replaced?.changes.length
        ? `Models saved · ${replaced.changes.length} ${replaced.changes.length === 1 ? 'use' : 'uses'} replaced`
        : 'Models saved',
      itemId: added.find((row) => row.item)?.item?.id,
      share: { connectionId: before.connection_id, models: added.map((row) => row.id) },
      panel: props.panel,
      undo: () => void undo().catch(() => undefined),
    });
    return true;
  };
  const discard = () => {
    choice()?.discard();
    impact.reset();
    setFixing(false);
  };
  const guard = createUnsavedGuard({
    dirty,
    save,
    discard,
    canSave: () => impact.issues() === 0,
  });
  /** Back from the list of issues: every use shown is settled. */
  const fixed = () => {
    impact.review();
    setFixing(false);
  };
  /** Back to the model it started from, or to the list. */
  const leave = () =>
    view()?.model && props.panel.canGoBack() ? props.panel.back() : props.panel.close();
  const saveAndLeave = async () => {
    if (await save()) leave();
  };

  return (
    <SidePanel
      open={view() !== null}
      label={fixing() ? issuesLabel(impact.lost().length) : title()}
      title={fixing() ? issuesLabel(impact.lost().length) : title()}
      contentKey={view()?.connectionId}
      class="side-panel--wide"
      onClose={props.panel.close}
      onBack={fixing() ? fixed : props.panel.canGoBack() ? props.panel.back : undefined}
      backLabel={fixing() ? title() : undefined}
      guard={guard}
      footer={
        <Show
          when={!fixing()}
          fallback={
            <button
              type="button"
              class="btn btn--primary btn--sm"
              disabled={impact.lost().some((use) => impact.value(use) === '')}
              onClick={fixed}
            >
              Done
            </button>
          }
        >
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
              <ImpactWarning impact={impact} />
            </span>
            <button type="button" class="btn btn--outline btn--sm" onClick={discard}>
              Discard
            </button>
            <Show
              when={impact.issues() === 0}
              fallback={
                <button
                  type="button"
                  class="btn btn--primary btn--sm"
                  onClick={() => setFixing(true)}
                >
                  {issuesLabel(impact.issues())}
                </button>
              }
            >
              <button
                type="button"
                class="btn btn--primary btn--sm"
                onClick={() => void saveAndLeave()}
              >
                Save
              </button>
            </Show>
          </Show>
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
      <Show when={fixing()}>
        <FixIssues impact={impact} />
      </Show>
      <Show
        when={!fixing() && choice()}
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
