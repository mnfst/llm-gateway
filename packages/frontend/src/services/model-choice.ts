import { createMemo, createSignal } from 'solid-js';
import type { ConnectionModel, ConnectionModels, ModelFeature, ModelItem } from 'manifest-shared';

/** What a draft holds: every model, future ones included, or a list. */
export type Choice = ReadonlySet<string> | 'all';

/** One line of the editor: a model of the connection, with what the store knows of it. */
export interface ChoiceRow extends ConnectionModel {
  item?: ModelItem;
  /** What to say on the right, when it is not its price and context. */
  facts?: string;
}

export interface ChoiceFilter {
  search: string;
  features: readonly ModelFeature[];
  /** Only the ones that are ticked. */
  selected: boolean;
  /** Only the ones the provider added since the last choice. */
  isNew: boolean;
}

export const NO_CHOICE_FILTER: ChoiceFilter = {
  search: '',
  features: [],
  selected: false,
  isNew: false,
};

export function savedChoice(saved: Pick<ConnectionModels, 'all' | 'models'>): Choice {
  return saved.all
    ? 'all'
    : new Set(saved.models.filter((model) => model.active).map((model) => model.id));
}

const holds = (choice: Choice, id: string) => choice === 'all' || choice.has(id);

/** What the connection serves, with the store's facts. The model asked for comes first. */
export function choiceRows(
  saved: ConnectionModels,
  items: readonly ModelItem[],
  pinned?: string,
): ChoiceRow[] {
  const byModel = new Map<string, ModelItem>();
  for (const item of items) {
    for (const offer of item.offers) {
      if (offer.connections.some((connection) => connection.id === saved.connection_id)) {
        byModel.set(offer.model, item);
      }
    }
  }
  return saved.models
    .map((model) => ({ ...model, item: byModel.get(model.id) }))
    .sort(
      (a, b) =>
        Number(b.id === pinned) - Number(a.id === pinned) ||
        Number(b.is_new) - Number(a.is_new) ||
        a.name.localeCompare(b.name),
    );
}

/**
 * A choice of models being made. Nothing is sent before it is saved, a filter
 * never unticks anything, and every action can be undone.
 */
export function createModelChoice(
  saved: Pick<ConnectionModels, 'all' | 'initial' | 'models'>,
  rows: () => readonly ChoiceRow[],
) {
  const [base, setBase] = createSignal(savedChoice(saved));
  const [steps, setSteps] = createSignal<Choice[]>([]);
  const [filter, setFilter] = createSignal<ChoiceFilter>(NO_CHOICE_FILTER);
  const choice = (): Choice => steps()[steps().length - 1] ?? base();
  const isOn = (id: string) => holds(choice(), id);
  const change = (next: Choice) => setSteps([...steps(), next]);
  /** The ticked ids, spelled out. */
  const ids = () =>
    rows()
      .map((row) => row.id)
      .filter(isOn);

  const shown = createMemo(() => {
    const { search, features, selected, isNew } = filter();
    const words = search.trim().toLowerCase().split(/\s+/).filter(Boolean);
    return rows().filter((row) => {
      const text =
        `${row.name} ${row.id} ${row.item?.maker_name ?? ''} ${row.facts ?? ''}`.toLowerCase();
      return (
        words.every((word) => text.includes(word)) &&
        features.every((feature) => row.item?.features.includes(feature)) &&
        (!selected || isOn(row.id)) &&
        (!isNew || row.is_new)
      );
    });
  });

  const added = () => rows().filter((row) => isOn(row.id) && !holds(base(), row.id)).length;
  const removed = () => rows().filter((row) => !isOn(row.id) && holds(base(), row.id)).length;
  const setMany = (targets: readonly ChoiceRow[], on: boolean) => {
    const next = new Set(ids());
    for (const { id } of targets) {
      if (on) next.add(id);
      else next.delete(id);
    }
    change(next);
  };

  return {
    choice,
    isOn,
    shown,
    filter,
    setFilter: (part: Partial<ChoiceFilter>) => setFilter({ ...filter(), ...part }),
    selectedCount: () => ids().length,
    toggle: (row: ChoiceRow) => setMany([row], !isOn(row.id)),
    setMany,
    activateAll: () => change('all'),
    /** These and no other. */
    only: (wanted: Iterable<string>) => change(new Set(wanted)),
    deactivateAll: () => change(new Set<string>()),
    /** The first choice made for this connection, or every model. */
    reset: () => change(saved.initial ? new Set(saved.initial) : 'all'),
    canUndo: () => steps().length > 0,
    undo: () => setSteps(steps().slice(0, -1)),
    added,
    removed,
    dirty: () =>
      added() + removed() > 0 ||
      (steps().length > 0 && (choice() === 'all') !== (base() === 'all')),
    discard: () => setSteps([]),
    /** What the API takes: `null` is every model. */
    body: () => (choice() === 'all' ? null : ids()),
    settled: () => {
      setBase(choice());
      setSteps([]);
    },
  };
}

export type ModelChoice = ReturnType<typeof createModelChoice>;
