import { createMemo, createResource, createSignal, For, Show, type Component } from 'solid-js';
import { isModelAllowed } from 'manifest-shared';
import { changeKeyLimits, getKeyLimits } from '../../services/api/store.js';
import { keyCount, readShareView, restoreLimits } from '../../services/key-limits.js';
import type { Panel } from '../../services/panel.js';
import type { StoreData } from '../../services/store-data.js';
import { toast } from '../../services/toast-store.js';
import SidePanel from '../ui/SidePanel.jsx';

/** Adds models to limited keys, in the right panel: `?panel=share:<connection>:<model>[,<model>…]`. */
const ShareModelsPanel: Component<{ store: StoreData; panel: Panel }> = (props) => {
  const view = () => (props.panel.view()?.kind === 'share' ? props.panel.view()!.id : null);
  const target = () => readShareView(view() ?? '');
  const connection = () => props.store.connections().find(({ id }) => id === target().connectionId);
  const [limits] = createResource(view, () => getKeyLimits());
  const [left, setLeft] = createSignal<readonly string[]>([]);
  const [busy, setBusy] = createSignal(false);

  const models = createMemo(() => {
    const from = connection();
    if (!from) return [];
    return target().models.map((model) => ({
      provider: from.provider,
      authType: from.authType,
      model,
    }));
  });
  /** The limited keys that do not have them all. */
  const keys = () =>
    (limits.error || !view() ? [] : (limits()?.keys ?? [])).filter(
      ({ allowed }) => allowed && models().some((model) => !isModelAllowed(allowed, model)),
    );
  const picked = () => keys().filter(({ name }) => !left().includes(name));
  const toggle = (name: string) =>
    setLeft(left().includes(name) ? left().filter((other) => other !== name) : [...left(), name]);

  const add = async () => {
    const changed = picked();
    setBusy(true);
    try {
      await changeKeyLimits(
        changed.map(({ name }) => name),
        { add: models() },
      );
      toast.success(`Added to ${keyCount(changed.length)}`, undefined, {
        label: 'Undo',
        run: () => void restoreLimits(changed).catch(() => undefined),
      });
      props.panel.close();
    } catch {
      // The request already said why.
    } finally {
      setBusy(false);
    }
  };

  return (
    <SidePanel
      open={view() !== null}
      label="Add to limited keys"
      title="Add to limited keys"
      contentKey={view() ?? undefined}
      onClose={props.panel.close}
      onBack={props.panel.canGoBack() ? props.panel.back : undefined}
      footer={
        <button
          type="button"
          class="btn btn--primary btn--sm"
          disabled={busy() || picked().length === 0}
          onClick={() => void add()}
        >
          Add to {keyCount(picked().length)}
        </button>
      }
    >
      <p class="choose-models__asked">{target().models.join(', ')}</p>
      <Show when={limits.error}>
        <p role="alert">The keys could not be loaded.</p>
      </Show>
      <Show when={limits.state === 'ready' && connection() && keys().length === 0}>
        <p role="status">Every limited key has these models.</p>
      </Show>
      <For each={keys()}>
        {(key) => (
          <label class="choose-models__row">
            <input
              type="checkbox"
              checked={!left().includes(key.name)}
              onChange={() => toggle(key.name)}
            />
            <span class="choose-models__name">{key.display_name}</span>
            <span class="choose-models__facts">
              {key.allowed!.length} {key.allowed!.length === 1 ? 'model' : 'models'}
            </span>
          </label>
        )}
      </For>
    </SidePanel>
  );
};

export default ShareModelsPanel;
