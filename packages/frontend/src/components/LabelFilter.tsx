import { createSignal, For, Show, type Component } from 'solid-js';
import { formatLabel, type Labels } from 'manifest-shared';
import Select from './Select.jsx';
import '../styles/labels.css';

export interface LabelFilterOption {
  name: string;
  values: string[];
}

interface LabelFilterProps {
  /** The names and values the user can pick from. */
  options: LabelFilterOption[];
  /** The active filters, one value per name. */
  labelFilters: Labels;
  onChange: (labelFilters: Labels) => void;
}

/**
 * The "Labels" filter: pick a name, then a value. Each active filter is a
 * removable chip "name: value". Picking a second value for a name replaces it.
 */
const LabelFilter: Component<LabelFilterProps> = (props) => {
  const [pendingName, setPendingName] = createSignal('');

  const activeEntries = () =>
    Object.entries(props.labelFilters).sort(([a], [b]) => a.localeCompare(b));
  const nameOptions = () =>
    props.options.map((option) => ({ label: option.name, value: option.name }));
  const valueOptions = () =>
    (props.options.find((option) => option.name === pendingName())?.values ?? []).map((value) => ({
      label: value,
      value,
    }));

  const pickValue = (value: string) => {
    const name = pendingName();
    setPendingName('');
    props.onChange({ ...props.labelFilters, [name]: value });
  };

  const remove = (name: string) => {
    const next = { ...props.labelFilters };
    delete next[name];
    props.onChange(next);
  };

  return (
    <div class="label-filter" data-testid="label-filter">
      <For each={activeEntries()}>
        {([name, value]) => (
          <span class="label-chip label-filter__chip">
            {formatLabel(name, value)}
            <button
              type="button"
              class="label-filter__remove"
              aria-label={`Remove the filter ${formatLabel(name, value)}`}
              title="Remove filter"
              onClick={() => remove(name)}
            >
              <svg width="10" height="10" viewBox="0 0 24 24" aria-hidden="true">
                <path
                  d="M6 6l12 12M18 6L6 18"
                  stroke="currentColor"
                  stroke-width="2.5"
                  stroke-linecap="round"
                />
              </svg>
            </button>
          </span>
        )}
      </For>
      <Show when={props.options.length > 0}>
        <div class="label-filter__picker">
          <div class="label-filter__select">
            <Select
              value={pendingName()}
              onChange={setPendingName}
              options={nameOptions()}
              placeholder="Labels"
            />
          </div>
          <Show when={pendingName()}>
            <div class="label-filter__select">
              <Select
                value=""
                onChange={pickValue}
                options={valueOptions()}
                placeholder={`Pick a ${pendingName()} value`}
              />
            </div>
          </Show>
        </div>
      </Show>
    </div>
  );
};

/** Filter options from GET /labels: every name with its listed values. */
export function labelFilterOptionsFrom(
  summaries: Array<{ name: string; values: Array<{ value: string }> }> | null | undefined,
): LabelFilterOption[] {
  if (!Array.isArray(summaries)) return [];
  return summaries.map((summary) => ({
    name: summary.name,
    values: summary.values.map((entry) => entry.value),
  }));
}

export default LabelFilter;
