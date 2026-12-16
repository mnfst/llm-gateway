import {
  createEffect,
  createMemo,
  createResource,
  createSignal,
  Index,
  Show,
  type Component,
} from 'solid-js';
import {
  MAX_LABELS_PER_KEY,
  SUGGESTED_LABEL_NAMES,
  TOOL_LABEL_NAME,
  validateLabelName,
  validateLabelValue,
  type Labels,
} from 'manifest-shared';
import HeaderComboBox, { type HeaderSuggestion } from './HeaderComboBox.jsx';
import ToolComboBox from './ToolComboBox.jsx';
import { getLabels, type LabelSummary } from '../services/api.js';
import '../styles/routing-header-tiers.css';
import '../styles/labels.css';

export interface LabelRow {
  name: string;
  value: string;
  /** The user left the name field at least once. */
  nameTouched?: boolean;
  /** The user left the value field at least once. */
  valueTouched?: boolean;
}

export interface LabelRowErrors {
  name: string | null;
  value: string | null;
}

export interface LabelEditorState {
  labels: Labels;
  /** False while a row has an error or misses its name or its value. */
  valid: boolean;
}

/** Names are stored lowercase (C3): the field shows the stored name as the user types. */
export const toLabelName = (raw: string): string => raw.toLowerCase();

const isBlank = (row: LabelRow): boolean => row.name.trim() === '' && row.value.trim() === '';

/**
 * The error of each field of each row, from the shared validators. A blank row
 * has none: it is ignored on save. A field left empty shows its error only once
 * the user has left it, so typing a name does not flag the value at once.
 */
export function labelRowErrors(rows: readonly LabelRow[]): LabelRowErrors[] {
  const seen = new Set<string>();
  return rows.map((row) => {
    if (isBlank(row)) return { name: null, value: null };
    const name = row.name.trim();
    let nameError: string | null = null;
    if (name === '') {
      nameError = row.nameTouched ? 'Add a name, or remove this label.' : null;
    } else {
      nameError = validateLabelName(name);
      if (!nameError && seen.has(name)) nameError = `The name "${name}" is used twice.`;
      seen.add(name);
    }
    let valueError: string | null = null;
    if (row.value.trim() === '') {
      valueError = row.valueTouched ? 'Add a value, or remove this label.' : null;
    } else {
      valueError = validateLabelValue(row.value, name || undefined);
    }
    return { name: nameError, value: valueError };
  });
}

/** The labels the rows describe, and whether they can be saved. */
export function labelRowsState(rows: readonly LabelRow[]): LabelEditorState {
  const errors = labelRowErrors(rows);
  let valid = true;
  const labels: Labels = {};
  rows.forEach((row, index) => {
    if (isBlank(row)) return;
    const name = row.name.trim();
    const value = row.value.trim();
    if (!name || !value || errors[index]!.name || errors[index]!.value) {
      valid = false;
      return;
    }
    labels[name] = value;
  });
  return { labels, valid };
}

/**
 * The names and values the workspace already uses, for the comboboxes. A
 * failed lookup leaves only the suggested names: labelling still works.
 */
export function useLabelSuggestions() {
  const [summaries] = createResource(getLabels);
  const loaded = (): LabelSummary[] =>
    summaries.state === 'ready' || summaries.state === 'refreshing' ? (summaries.latest ?? []) : [];

  const names = createMemo<HeaderSuggestion[]>(() => {
    const seen = new Set<string>(SUGGESTED_LABEL_NAMES);
    const out: HeaderSuggestion[] = SUGGESTED_LABEL_NAMES.map((name) => ({
      label: name,
      value: name,
      group: 'Suggested',
    }));
    for (const summary of loaded()) {
      if (seen.has(summary.name)) continue;
      seen.add(summary.name);
      out.push({ label: summary.name, value: summary.name, group: 'In use' });
    }
    return out;
  });

  const values = (name: string): HeaderSuggestion[] => {
    const summary = loaded().find((s) => s.name === name.trim());
    return (summary?.values ?? []).map((v) => ({ label: v.value, value: v.value }));
  };

  return { names, values };
}

interface Props {
  /** The labels the editor starts from. Read once, when it mounts. */
  initial?: Labels | null;
  onChange: (state: LabelEditorState) => void;
  disabled?: boolean;
  /** One row, no add or remove button: the bulk "Add label" dialog. */
  single?: boolean;
  /** Prefix of the inputs' ids, unique per page. */
  idPrefix?: string;
}

/**
 * Name and value rows for a key's labels. The name turns lowercase as the user
 * types and suggests tool, user, project, client and team, then the names
 * already in use. The value of a tool row lists the known tools (S9-D6); any
 * other value suggests the values already used for that name.
 */
const LabelEditor: Component<Props> = (props) => {
  const startRows = (): LabelRow[] => {
    const rows = Object.entries(props.initial ?? {}).map(([name, value]) => ({ name, value }));
    return props.single && rows.length === 0 ? [{ name: '', value: '' }] : rows;
  };
  const [rows, setRows] = createSignal<LabelRow[]>(startRows());
  const suggestions = useLabelSuggestions();
  const errors = createMemo(() => labelRowErrors(rows()));
  const atLimit = () => rows().length >= MAX_LABELS_PER_KEY;
  const prefix = () => props.idPrefix ?? 'labels';

  createEffect(() => props.onChange(labelRowsState(rows())));

  const updateRow = (index: number, patch: Partial<LabelRow>) =>
    setRows((current) => current.map((row, i) => (i === index ? { ...row, ...patch } : row)));
  const addRow = () => {
    if (atLimit()) return;
    setRows((current) => [...current, { name: '', value: '' }]);
  };
  const removeRow = (index: number) => setRows((current) => current.filter((_, i) => i !== index));

  return (
    <div class="label-editor">
      <Index each={rows()}>
        {(row, index) => (
          <div class="label-editor__row">
            <div class="label-editor__field">
              <HeaderComboBox
                id={`${prefix()}-name-${index}`}
                ariaLabel="Label name"
                value={row().name}
                normalize={toLabelName}
                onInput={(name) => updateRow(index, { name })}
                onBlur={() => updateRow(index, { nameTouched: true })}
                suggestions={suggestions.names()}
                placeholder="name"
                invalid={errors()[index]?.name != null}
                errorMessage={errors()[index]?.name ?? undefined}
                disabled={props.disabled}
                freeForm={false}
              />
            </div>
            <div class="label-editor__field">
              <Show
                when={row().name.trim() === TOOL_LABEL_NAME}
                fallback={
                  <HeaderComboBox
                    id={`${prefix()}-value-${index}`}
                    ariaLabel="Label value"
                    value={row().value}
                    onInput={(value) => updateRow(index, { value })}
                    onBlur={() => updateRow(index, { valueTouched: true })}
                    suggestions={suggestions.values(row().name)}
                    placeholder="value"
                    invalid={errors()[index]?.value != null}
                    errorMessage={errors()[index]?.value ?? undefined}
                    disabled={props.disabled}
                    freeForm={false}
                  />
                }
              >
                <ToolComboBox
                  id={`${prefix()}-value-${index}`}
                  ariaLabel="Label value"
                  value={row().value}
                  onInput={(value) => updateRow(index, { value })}
                  onBlur={() => updateRow(index, { valueTouched: true })}
                  placeholder="Pick a tool"
                  invalid={errors()[index]?.value != null}
                  errorMessage={errors()[index]?.value ?? undefined}
                  disabled={props.disabled}
                />
              </Show>
            </div>
            <Show when={!props.single}>
              <button
                type="button"
                class="label-editor__remove"
                aria-label={`Remove label ${row().name || index + 1}`}
                title="Remove label"
                disabled={props.disabled}
                onClick={() => removeRow(index)}
              >
                <svg
                  width="14"
                  height="14"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="2"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                  aria-hidden="true"
                >
                  <path d="M18 6 6 18" />
                  <path d="m6 6 12 12" />
                </svg>
              </button>
            </Show>
          </div>
        )}
      </Index>
      <Show when={!props.single}>
        <div class="label-editor__actions">
          <button
            type="button"
            class="btn btn--outline btn--sm"
            onClick={addRow}
            disabled={props.disabled || atLimit()}
          >
            Add label
          </button>
          <Show when={atLimit()}>
            <span class="label-editor__limit">
              A key holds {MAX_LABELS_PER_KEY} labels at most.
            </span>
          </Show>
        </div>
      </Show>
    </div>
  );
};

export default LabelEditor;
