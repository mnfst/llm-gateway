import { A } from '@solidjs/router';
import {
  createEffect,
  createResource,
  createSignal,
  createUniqueId,
  For,
  on,
  Show,
  type Component,
} from 'solid-js';
import {
  allowedModelKey,
  modelUseId,
  rankReplacements,
  replacedModel,
  type ModelUse,
  type ModelUses,
} from 'manifest-shared';
import { getModelUses, replaceModel, undoReplace } from '../../services/api/store.js';
import { keyIcon } from '../../services/key-icon.js';
import {
  choiceLabel,
  choiceReason,
  chooseForAll,
  initialDraft,
  NONE,
  noneText,
  optionsFor,
  replacedText,
  replacementsOf,
  unresolvedCount,
  useText,
  type ReplaceDraft,
} from '../../services/model-replace.js';
import type { Panel } from '../../services/panel.js';
import { toast } from '../../services/toast-store.js';
import { createUnsavedGuard } from '../../services/unsaved-guard.js';
import SidePanel from '../ui/SidePanel.jsx';
import '../../styles/store.css';

interface Props {
  panel: Panel;
  /** Called once the routing changed, and again after an undo. */
  onReplaced?: () => void;
}

/**
 * Replaces a model wherever the keys use it: `?panel=replace:<store id>`.
 * Nothing changes before Replace, and then everything at once.
 */
const ReplaceModelPanel: Component<Props> = (props) => {
  const view = () => (props.panel.view()?.kind === 'replace' ? props.panel.view()!.id : null);
  const [data, { refetch }] = createResource(view, (model) => getModelUses({ model }));
  const [draft, setDraft] = createSignal<ReplaceDraft>({});
  const [start, setStart] = createSignal<ReplaceDraft>({});
  const [forAll, setForAll] = createSignal('');
  const [skipped, setSkipped] = createSignal(0);
  const [opened, setOpened] = createSignal<string | null>(null);
  const [busy, setBusy] = createSignal(false);

  createEffect(
    on(
      () => (data.error ? undefined : data.latest),
      (loaded) => {
        const first = loaded ? initialDraft(loaded) : {};
        setStart(first);
        setDraft(first);
        setForAll('');
        setSkipped(0);
        setOpened(null);
      },
    ),
  );

  const loaded = (): ModelUses | undefined => (view() && !data.error ? data.latest : undefined);
  const name = () => loaded()?.uses[0]?.name ?? view() ?? '';
  const keysUsing = () => {
    const current = loaded();
    if (!current) return [];
    const names = [...new Set(current.uses.map((use) => use.key))];
    return names.map((key) => ({
      key: current.keys.find((candidate) => candidate.name === key)!,
      uses: current.uses.filter((use) => use.key === key),
    }));
  };
  /** Every model one of the keys may take, best first. */
  const allOptions = () => {
    const current = loaded();
    if (!current || current.uses.length === 0) return [];
    const usable = new Map(
      current.uses.flatMap((use) =>
        optionsFor(use, current).map(({ choice }) => [allowedModelKey(choice), choice] as const),
      ),
    );
    return rankReplacements(replacedModel(current.uses[0]!, current.choices), [...usable.values()]);
  };
  const dirty = () => JSON.stringify(draft()) !== JSON.stringify(start());
  const left = () => unresolvedCount(draft());
  const choose = (use: ModelUse, value: string) =>
    setDraft((current) => ({ ...current, [modelUseId(use)]: value }));
  const applyToAll = () => {
    const result = chooseForAll(loaded()!, draft(), forAll());
    setDraft(result.draft);
    setSkipped(result.skipped);
  };

  const replace = async (): Promise<boolean> => {
    const current = loaded()!;
    setBusy(true);
    try {
      const result = await replaceModel(replacementsOf(current, draft()));
      setStart(draft());
      props.onReplaced?.();
      const undo = async () => {
        await undoReplace(result.undo!).catch(() => undefined);
        props.onReplaced?.();
      };
      toast.success(replacedText(name(), result), undefined, {
        label: 'Undo',
        run: () => void undo(),
      });
      return true;
    } catch {
      // The request already said why. The draft stays.
      return false;
    } finally {
      setBusy(false);
    }
  };
  const guard = createUnsavedGuard({
    dirty,
    save: replace,
    discard: () => setDraft(start()),
    canSave: () => left() === 0,
  });
  const replaceAndClose = async () => {
    if (await replace()) props.panel.close();
  };

  const openedKey = () => keysUsing().find(({ key }) => key.name === opened())?.key;

  return (
    <SidePanel
      open={view() !== null}
      label={openedKey()?.display_name ?? `Replace ${name()}`}
      title={openedKey()?.display_name ?? `Replace ${name()}`}
      contentKey={`${view()}:${opened() ?? ''}`}
      onClose={props.panel.close}
      onBack={
        opened() ? () => setOpened(null) : props.panel.canGoBack() ? props.panel.back : undefined
      }
      backLabel={opened() ? `Replace ${name()}` : undefined}
      guard={guard}
      footer={
        <Show when={!opened() && loaded()?.uses.length}>
          <Show when={left() > 0}>
            <span class="choose-models__change" role="status">
              Choose a model for {left()} {left() === 1 ? 'use' : 'uses'}
            </span>
          </Show>
          <button type="button" class="btn btn--outline btn--sm" onClick={props.panel.close}>
            Cancel
          </button>
          <button
            type="button"
            class="btn btn--primary btn--sm"
            disabled={busy() || left() > 0}
            onClick={() => void replaceAndClose()}
          >
            Replace
          </button>
        </Show>
      }
    >
      <Show when={data.error}>
        <p role="alert">
          The keys could not be loaded.{' '}
          <button type="button" class="btn btn--outline btn--sm" onClick={() => void refetch()}>
            Retry
          </button>
        </p>
      </Show>
      <Show when={loaded()} fallback={data.loading && <span class="skeleton skeleton--text" />}>
        {(current) => (
          <Show
            when={openedKey()}
            fallback={
              <Show
                when={current().uses.length > 0}
                fallback={<p class="model-product__none">No key uses this model.</p>}
              >
                <div class="replace-model">
                  <div class="replace-model__all">
                    <label for="replace-all">Replace all with</label>
                    <select
                      id="replace-all"
                      class="select"
                      value={forAll()}
                      onChange={(event) => setForAll(event.currentTarget.value)}
                    >
                      <option value="">Choose a model</option>
                      <For each={allOptions()}>
                        {({ choice }) => (
                          <option value={allowedModelKey(choice)}>{choiceLabel(choice)}</option>
                        )}
                      </For>
                      <option value={NONE}>No replacement</option>
                    </select>
                    <button
                      type="button"
                      class="btn btn--outline btn--sm"
                      disabled={!forAll()}
                      onClick={applyToAll}
                    >
                      Apply
                    </button>
                  </div>
                  <Show when={skipped() > 0}>
                    <p class="choose-models__later" role="status">
                      {skipped()} {skipped() === 1 ? 'use keeps its' : 'uses keep their'} choice:
                      the key cannot use that model.
                    </p>
                  </Show>
                  <p class="choose-models__later">
                    Suggestions are active models the key may use that return the same things, read
                    as much and have the same features, paid the same way when possible, the closest
                    price first.
                  </p>
                  <ul class="used-by__list">
                    <For each={keysUsing()}>
                      {(group) => (
                        <li class="replace-model__key">
                          <div class="replace-model__key-head">
                            <img
                              src={keyIcon(group.key.platform, null)}
                              alt=""
                              width="20"
                              height="20"
                            />
                            <strong>{group.key.display_name}</strong>
                            <button
                              type="button"
                              class="btn btn--ghost btn--sm"
                              onClick={() => setOpened(group.key.name)}
                            >
                              Open {group.key.display_name} →
                            </button>
                          </div>
                          <For each={group.uses}>
                            {(use) => (
                              <UseRow
                                use={use}
                                data={current()}
                                value={draft()[modelUseId(use)] ?? ''}
                                onChange={(value) => choose(use, value)}
                              />
                            )}
                          </For>
                        </li>
                      )}
                    </For>
                  </ul>
                </div>
              </Show>
            }
          >
            {(key) => <KeyUses name={key().name} />}
          </Show>
        )}
      </Show>
    </SidePanel>
  );
};

const UseRow: Component<{
  use: ModelUse;
  data: ModelUses;
  value: string;
  onChange: (value: string) => void;
}> = (props) => {
  const options = () => optionsFor(props.use, props.data);
  const chosen = () =>
    options().find(({ choice }) => allowedModelKey(choice) === props.value)?.choice;
  const from = () => replacedModel(props.use, props.data.choices);
  const id = createUniqueId();
  return (
    <div class="replace-model__use">
      <label for={id}>{useText(props.use)}</label>
      <select
        id={id}
        class="select"
        value={props.value}
        onChange={(event) => props.onChange(event.currentTarget.value)}
      >
        <option value="" disabled>
          Choose a model
        </option>
        <For each={options()}>
          {({ choice }) => <option value={allowedModelKey(choice)}>{choiceLabel(choice)}</option>}
        </For>
        <option value={NONE}>No replacement</option>
      </select>
      <span class="replace-model__why">
        <Show when={chosen()} fallback={props.value === NONE ? noneText(props.use) : ''}>
          {(choice) => choiceReason(from(), choice())}
        </Show>
        <Show when={options().length === 0 && props.value !== NONE}>
          {' '}
          This key may use no other active model.
        </Show>
      </span>
      <Show when={props.use.has_params && chosen()}>
        <span class="replace-model__why">
          Its parameters stay with this model: the new one starts with its defaults.
        </span>
      </Show>
    </div>
  );
};

/** What one key routes to, inside the same panel: Back returns to the draft as it was. */
const KeyUses: Component<{ name: string }> = (props) => {
  const [uses] = createResource(
    () => props.name,
    (agent) => getModelUses({ agent }),
  );
  return (
    <div class="used-by">
      <Show when={uses()} fallback={<span class="skeleton skeleton--text" />}>
        {(loaded) => (
          <ul class="used-by__list">
            <For each={loaded().uses}>
              {(use) => (
                <li class="used-by__key">
                  <span class="used-by__text">
                    <strong>{use.name}</strong>
                    <span>{useText(use)}</span>
                  </span>
                </li>
              )}
            </For>
          </ul>
        )}
      </Show>
      <A class="btn btn--outline btn--sm" href={`/keys/${encodeURIComponent(props.name)}/routing`}>
        Open its routing page
      </A>
    </div>
  );
};

export default ReplaceModelPanel;
