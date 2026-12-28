import { For, Show, type Component } from 'solid-js';
import type { ModelFeature } from 'manifest-shared';
import type { ChoiceRow, ModelChoice } from '../../services/model-choice.js';
import { FEATURE_LABELS, formatContext, offerPrice } from '../../services/store-view.js';
import VirtualList from '../VirtualList.jsx';

const ROW_HEIGHT = 52;

export interface ChooseModelsProps {
  choice: ModelChoice;
  rows: readonly ChoiceRow[];
  connectionId?: string;
  /** Who adds models over time: "OpenAI". Left out for the limit of a key. */
  providerName?: string;
}

/** Every model of one connection, to turn on and off one by one or many at once. */
const ChooseModels: Component<ChooseModelsProps> = (props) => {
  const choice = () => props.choice;
  const filter = () => choice().filter();
  const shown = () => choice().shown();
  const narrowed = () => shown().length < props.rows.length;
  const allShownOn = () => shown().every((row) => choice().isOn(row.id));
  const newCount = () => props.rows.filter((row) => row.is_new).length;
  const features = () =>
    (Object.keys(FEATURE_LABELS) as ModelFeature[]).filter((feature) =>
      props.rows.some((row) => row.item?.features.includes(feature)),
    );
  const toggleFeature = (feature: ModelFeature) =>
    choice().setFilter({
      features: filter().features.includes(feature)
        ? filter().features.filter((other) => other !== feature)
        : [...filter().features, feature],
    });

  const Chip: Component<{ on: boolean; label: string; onClick: () => void }> = (chip) => (
    <button
      type="button"
      class="choose-models__chip"
      classList={{ 'choose-models__chip--on': chip.on }}
      aria-pressed={chip.on}
      onClick={chip.onClick}
    >
      {chip.label}
    </button>
  );

  const facts = (row: ChoiceRow) => {
    if (row.facts !== undefined) return row.facts;
    const offer = row.item?.offers.find((candidate) =>
      candidate.connections.some(({ id }) => id === props.connectionId),
    );
    return [
      offer?.auth_type === 'api_key' ? offerPrice(offer) : null,
      row.item?.context_window ? formatContext(row.item.context_window) : null,
    ]
      .filter((fact) => fact && fact !== '—')
      .join(' · ');
  };

  return (
    <div class="choose-models">
      <input
        type="search"
        class="store-page__search"
        placeholder="Search a model"
        aria-label="Search a model"
        value={filter().search}
        onInput={(event) => choice().setFilter({ search: event.currentTarget.value })}
      />
      <div class="choose-models__chips" role="group" aria-label="Filters">
        <Chip
          on={filter().selected}
          label={`Selected (${choice().selectedCount()})`}
          onClick={() => choice().setFilter({ selected: !filter().selected })}
        />
        <Show when={newCount() > 0}>
          <Chip
            on={filter().isNew}
            label={`New (${newCount()})`}
            onClick={() => choice().setFilter({ isNew: !filter().isNew })}
          />
        </Show>
        <For each={features()}>
          {(feature) => (
            <Chip
              on={filter().features.includes(feature)}
              label={FEATURE_LABELS[feature]}
              onClick={() => toggleFeature(feature)}
            />
          )}
        </For>
      </div>
      <div class="choose-models__bulk">
        <Show
          when={narrowed()}
          fallback={
            <Show
              when={props.providerName}
              fallback={
                <button
                  type="button"
                  class="btn btn--outline btn--sm"
                  disabled={allShownOn()}
                  onClick={() => choice().setMany(props.rows, true)}
                >
                  Select all
                </button>
              }
            >
              <button
                type="button"
                class="btn btn--outline btn--sm"
                disabled={choice().choice() === 'all'}
                onClick={() => choice().activateAll()}
              >
                Activate all
              </button>
            </Show>
          }
        >
          <button
            type="button"
            class="btn btn--outline btn--sm"
            disabled={shown().length === 0}
            onClick={() => choice().setMany(shown(), !allShownOn())}
          >
            {allShownOn() && shown().length > 0 ? 'Unselect' : 'Select'} the {shown().length}{' '}
            {shown().length === 1 ? 'result' : 'results'}
          </button>
        </Show>
        <button
          type="button"
          class="btn btn--outline btn--sm"
          disabled={choice().selectedCount() === 0}
          onClick={() => choice().deactivateAll()}
        >
          {props.providerName ? 'Deactivate all' : 'Unselect all'}
        </button>
        <Show when={props.providerName}>
          <button type="button" class="btn btn--ghost btn--sm" onClick={() => choice().reset()}>
            Reset
          </button>
        </Show>
        <button
          type="button"
          class="btn btn--ghost btn--sm"
          disabled={!choice().canUndo()}
          onClick={() => choice().undo()}
        >
          Undo
        </button>
      </div>
      <Show
        when={shown().length > 0}
        fallback={<p class="store-filters__none">No model matches these filters.</p>}
      >
        <VirtualList
          class="choose-models__list"
          items={shown()}
          itemHeight={() => ROW_HEIGHT}
          resetKey={JSON.stringify(filter())}
        >
          {(row) => (
            <label
              class="choose-models__row"
              classList={{ 'choose-models__row--off': !props.providerName && !row.active }}
            >
              <input
                type="checkbox"
                checked={choice().isOn(row.id)}
                onChange={() => choice().toggle(row)}
              />
              <span class="choose-models__name" title={row.id}>
                {row.name}
              </span>
              <Show when={row.is_new}>
                <span class="choose-models__new">New</span>
              </Show>
              <span class="choose-models__facts">{facts(row)}</span>
            </label>
          )}
        </VirtualList>
      </Show>
      <p class="choose-models__later">
        {!props.providerName
          ? 'Models added to the account later stay off for a limited key.'
          : choice().choice() === 'all'
            ? `Models ${props.providerName} adds later turn on by themselves.`
            : `Models ${props.providerName} adds later stay off, marked New.`}
      </p>
    </div>
  );
};

export default ChooseModels;
