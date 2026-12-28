import { createMemo, createResource, Show, type Component } from 'solid-js';
import { allowedModelKey, type AllowedModel } from 'manifest-shared';
import { changeKeyLimits, getKeyLimits, getStoreModels } from '../../services/api/store.js';
import { keyCount, limitRows, restoreLimits, sharedLimit } from '../../services/key-limits.js';
import { createModelChoice } from '../../services/model-choice.js';
import type { Panel } from '../../services/panel.js';
import { toast } from '../../services/toast-store.js';
import { createUnsavedGuard } from '../../services/unsaved-guard.js';
import SidePanel from '../ui/SidePanel.jsx';
import ChooseModels from './ChooseModels.jsx';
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

  const save = async () => {
    const { keys, choice, byId } = draft()!;
    const chosen = names();
    const models = choice.body()?.map((id) => plain(byId.get(id)!)) ?? null;
    try {
      await changeKeyLimits(chosen, { models });
    } catch {
      // The request already said why. The draft stays.
      return false;
    }
    choice.settled();
    props.onSaved();
    const undo = async () => {
      await restoreLimits(keys).catch(() => undefined);
      props.onSaved();
    };
    toast.success(
      models
        ? `${keyCount(chosen.length)} limited to ${models.length} ${models.length === 1 ? 'model' : 'models'}`
        : `${keyCount(chosen.length)} can use every active model`,
      undefined,
      { label: 'Undo', run: () => void undo() },
    );
    return true;
  };
  const guard = createUnsavedGuard({ dirty, save, discard: () => draft()?.choice.discard() });
  const saveAndClose = async () => {
    if (await save()) props.panel.close();
  };

  return (
    <SidePanel
      open={view() !== null}
      label={title()}
      title={title()}
      contentKey={view() ?? undefined}
      onClose={props.panel.close}
      onBack={props.panel.canGoBack() ? props.panel.back : undefined}
      guard={guard}
      footer={
        <Show
          when={dirty() || draft()?.mixed}
          fallback={
            <button type="button" class="btn btn--primary btn--sm" onClick={props.panel.close}>
              Done
            </button>
          }
        >
          <Show when={dirty()}>
            <button
              type="button"
              class="btn btn--outline btn--sm"
              onClick={() => draft()!.choice.discard()}
            >
              Discard
            </button>
          </Show>
          <button
            type="button"
            class="btn btn--primary btn--sm"
            onClick={() => void saveAndClose()}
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
      <Show when={draft()} fallback={saved.loading && <span class="skeleton skeleton--text" />}>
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
                  <strong>Every active model</strong>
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
