import { createMemo, createResource, createSignal, Show, type Component } from 'solid-js';
import { allowedModelKey, withKeyLimits, type AllowedModel } from 'manifest-shared';
import {
  changeKeyLimits,
  getKeyLimits,
  getModelUses,
  getStoreModels,
  undoReplace,
} from '../../services/api/store.js';
import { keyCount, limitRows, restoreLimits, sharedLimit } from '../../services/key-limits.js';
import { createModelChoice } from '../../services/model-choice.js';
import { createModelImpact, issuesLabel } from '../../services/model-impact.js';
import type { Panel } from '../../services/panel.js';
import { toast } from '../../services/toast-store.js';
import { createUnsavedGuard } from '../../services/unsaved-guard.js';
import SidePanel from '../ui/SidePanel.jsx';
import ChooseModels from './ChooseModels.jsx';
import FixIssues, { ImpactWarning } from './FixIssues.jsx';
import '../../styles/store.css';

/** The models that one or several keys may use, in the right panel: `?panel=limit:<key>[,<key>…]`. */
const LimitModelsPanel: Component<{ panel: Panel; onSaved: () => void }> = (props) => {
  const view = () => (props.panel.view()?.kind === 'limit' ? props.panel.view()!.id : null);
  const names = () => (view() ?? '').split(',').filter(Boolean);
  const [saved, { refetch }] = createResource(view, async () => {
    // The names of the models come from the store: without it, the list still works.
    const [limits, items] = await Promise.all([
      getKeyLimits(names()),
      getStoreModels().catch(() => []),
    ]);
    return { limits, items };
  });
  const draft = createMemo(() => {
    const loaded = saved.error || !view() ? undefined : saved();
    if (!loaded) return undefined;
    const { keys, models } = loaded.limits;
    const { allowed, mixed } = sharedLimit(keys);
    const on = allowed && new Set(allowed.map(allowedModelKey));
    const routed = new Set(keys.flatMap((key) => key.routed.map(allowedModelKey)));
    const rows = limitRows(loaded.limits, loaded.items, on ?? routed);
    const choice = createModelChoice(
      {
        all: !on,
        initial: null,
        models: rows.map((row) => ({ ...row, active: !on || on.has(row.id) })),
      },
      () => rows,
    );
    return { keys, mixed, rows, choice, routed, byId: new Map(models.map((m) => [idOf(m), m])) };
  });
  const limited = () => draft()!.choice.choice() !== 'all';
  const title = () => {
    const keys = draft()?.keys;
    return keys?.length === 1 ? `Models of ${keys[0]!.display_name}` : 'Limit models';
  };
  const dirty = () => draft()?.choice.dirty() ?? false;
  /** The limit Save gives every key: `null` for every active model. */
  const chosenModels = () => {
    const { choice, byId } = draft()!;
    return choice.body()?.map((id) => plain(byId.get(id)!)) ?? null;
  };

  // Every use of the account, to see what the new limit takes away from a route.
  const [uses] = createResource(view, () => getModelUses({}).catch(() => undefined));
  const impact = createModelImpact(
    () => (uses.error ? undefined : uses()),
    () => {
      const all = uses.error ? undefined : uses();
      if (!all || !draft()) return undefined;
      const models = chosenModels();
      return withKeyLimits(all, new Map(names().map((name) => [name, models])));
    },
  );
  const [fixing, setFixing] = createSignal(false);

  const save = async () => {
    const { keys, choice } = draft()!;
    const chosen = names();
    const models = chosenModels();
    let replaced;
    try {
      replaced = await changeKeyLimits(chosen, { models }, impact.fix());
    } catch {
      // The request already said why. The draft stays.
      return false;
    }
    choice.settled();
    impact.reset();
    setFixing(false);
    props.onSaved();
    // The limits come back first, then the routes go back to their models.
    const undo = async () => {
      await restoreLimits(keys).catch(() => undefined);
      if (replaced?.undo) await undoReplace(replaced.undo).catch(() => undefined);
      props.onSaved();
    };
    const count = replaced?.changes.length ?? 0;
    toast.success(
      (models
        ? `${keyCount(chosen.length)} limited to ${models.length} ${models.length === 1 ? 'model' : 'models'}`
        : `${keyCount(chosen.length)} can use every model that is on`) +
        (count > 0 ? ` · ${count} ${count === 1 ? 'use' : 'uses'} replaced` : ''),
      undefined,
      { label: 'Undo', run: () => void undo() },
    );
    return true;
  };
  const discard = () => {
    draft()?.choice.discard();
    impact.reset();
    setFixing(false);
  };
  const guard = createUnsavedGuard({
    dirty,
    save,
    discard,
    canSave: () => impact.issues() === 0,
  });
  const fixed = () => {
    impact.review();
    setFixing(false);
  };
  const saveAndClose = async () => {
    if (await save()) props.panel.close();
  };

  return (
    <SidePanel
      open={view() !== null}
      label={fixing() ? issuesLabel(impact.lost().length) : title()}
      title={fixing() ? issuesLabel(impact.lost().length) : title()}
      contentKey={view() ?? undefined}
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
            when={dirty() || draft()?.mixed}
            fallback={
              <button type="button" class="btn btn--primary btn--sm" onClick={props.panel.close}>
                Done
              </button>
            }
          >
            <span class="choose-models__change" role="status">
              <Show when={dirty() && limited()}>
                +{draft()!.choice.added()} added · −{draft()!.choice.removed()} removed
              </Show>
              <ImpactWarning impact={impact} />
            </span>
            <Show when={dirty()}>
              <button type="button" class="btn btn--outline btn--sm" onClick={discard}>
                Discard
              </button>
            </Show>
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
                onClick={() => void saveAndClose()}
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
      <Show when={fixing()}>
        <FixIssues impact={impact} />
      </Show>
      <Show
        when={!fixing() && draft()}
        fallback={!fixing() && saved.loading && <span class="skeleton skeleton--text" />}
      >
        {(current) => (
          <>
            <Show when={current().keys.length > 1}>
              <p class="choose-models__asked">
                {current()
                  .keys.map((key) => key.display_name)
                  .join(', ')}
              </p>
            </Show>
            <Show when={current().mixed}>
              <p class="choose-models__asked" role="status">
                These keys have different limits now. Saving gives them all the same one.
              </p>
            </Show>
            <fieldset class="limit-models__ways">
              <legend class="sr-only">Models the key can use</legend>
              <label class="limit-models__way">
                <input
                  type="radio"
                  name="limit"
                  checked={!limited()}
                  onChange={() => current().choice.activateAll()}
                />
                <span>
                  <strong>Every model that is on</strong>
                  <span>New models of the account included.</span>
                </span>
              </label>
              <label class="limit-models__way">
                <input
                  type="radio"
                  name="limit"
                  checked={limited()}
                  onChange={() => current().choice.only(current().routed)}
                />
                <span>
                  <strong>Only the models I pick</strong>
                  <span>A request for another model is refused.</span>
                </span>
              </label>
            </fieldset>
            <Show when={limited()}>
              <ChooseModels choice={current().choice} rows={current().rows} />
            </Show>
          </>
        )}
      </Show>
    </SidePanel>
  );
};

const idOf = (model: AllowedModel) => allowedModelKey(model);
const plain = ({ provider, authType, model }: AllowedModel): AllowedModel => ({
  provider,
  authType,
  model,
});

export default LimitModelsPanel;
