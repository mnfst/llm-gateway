import { createMemo, createSignal, For, Show, type Component } from 'solid-js';

export interface ModelChecklistItem {
  id: string;
  /** Optional second line, e.g. a price. */
  hint?: string;
}

interface Props {
  items: ModelChecklistItem[];
  /** Ids ticked when the list opens. */
  initialSelected?: Iterable<string>;
  /** Ids flagged with a "New" badge. */
  newIds?: ReadonlySet<string>;
  confirmLabel?: (count: number) => string;
  /** Allow confirming with nothing ticked (an empty allowlist). */
  allowEmpty?: boolean;
  busy?: boolean;
  onConfirm: (ids: string[]) => void;
  onCancel: () => void;
}

const defaultLabel = (n: number) => `Add ${n} model(s)`;

/** Searchable checkbox list for picking which fetched models to keep. */
const ModelChecklist: Component<Props> = (props) => {
  const [query, setQuery] = createSignal('');
  const [selected, setSelected] = createSignal(new Set<string>(props.initialSelected ?? []));

  const filtered = createMemo(() => {
    const q = query().trim().toLowerCase();
    return q ? props.items.filter((m) => m.id.toLowerCase().includes(q)) : props.items;
  });

  const setMany = (ids: string[], on: boolean) => {
    const next = new Set(selected());
    for (const id of ids) {
      if (on) next.add(id);
      else next.delete(id);
    }
    setSelected(next);
  };

  const toggle = (id: string) => setMany([id], !selected().has(id));
  // Only ids still in the list count, in list order (a saved id may be gone).
  const picked = () => props.items.map((m) => m.id).filter((id) => selected().has(id));
  const count = () => picked().length;
  const confirm = () => props.onConfirm(picked());

  return (
    <div class="model-checklist">
      <div class="model-checklist__head">
        <span class="model-checklist__count">
          {`${props.items.length} model${props.items.length === 1 ? '' : 's'} found`}
        </span>
        <div class="model-checklist__bulk">
          <button
            type="button"
            class="btn btn--ghost btn--sm"
            disabled={filtered().length === 0}
            onClick={() =>
              setMany(
                filtered().map((m) => m.id),
                true,
              )
            }
          >
            Select all
          </button>
          <button
            type="button"
            class="btn btn--ghost btn--sm"
            disabled={filtered().length === 0}
            onClick={() =>
              setMany(
                filtered().map((m) => m.id),
                false,
              )
            }
          >
            Deselect all
          </button>
        </div>
      </div>

      <input
        type="search"
        class="provider-detail__input model-checklist__search"
        placeholder="Search models (e.g. :free)"
        aria-label="Search models"
        value={query()}
        onInput={(e) => setQuery(e.currentTarget.value)}
      />

      <div class="model-checklist__list" role="group" aria-label="Models">
        <For
          each={filtered()}
          fallback={<div class="model-checklist__empty">No models match "{query()}"</div>}
        >
          {(item) => (
            <label class="model-checklist__row">
              <input
                type="checkbox"
                checked={selected().has(item.id)}
                onChange={() => toggle(item.id)}
              />
              <span class="model-checklist__name">{item.id}</span>
              <Show when={props.newIds?.has(item.id)}>
                <span class="model-checklist__badge">New</span>
              </Show>
              <Show when={item.hint}>
                <span class="model-checklist__hint">{item.hint}</span>
              </Show>
            </label>
          )}
        </For>
      </div>

      <div class="model-checklist__actions">
        <button type="button" class="btn btn--outline btn--sm" onClick={() => props.onCancel()}>
          Cancel
        </button>
        <button
          type="button"
          class="btn btn--primary btn--sm"
          disabled={props.busy || (!props.allowEmpty && count() === 0)}
          onClick={confirm}
        >
          {(props.confirmLabel ?? defaultLabel)(count())}
        </button>
      </div>
    </div>
  );
};

export default ModelChecklist;
