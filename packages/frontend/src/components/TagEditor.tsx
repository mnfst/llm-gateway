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
  MAX_TAGS_PER_KEY,
  SUGGESTED_TAG_NAMES,
  normalizeTagValue,
  validateTagName,
  validateTagValue,
  type Tags,
} from 'manifest-shared';
import HeaderComboBox, { type HeaderSuggestion } from './HeaderComboBox.jsx';
import { getTags, type TagSummary } from '../services/api.js';
import '../styles/routing-header-tiers.css';
import '../styles/tags.css';

export interface TagRow {
  name: string;
  value: string;
  /** The user left the name field at least once. */
  nameTouched?: boolean;
  /** The user left the value field at least once. */
  valueTouched?: boolean;
}

export interface TagRowErrors {
  name: string | null;
  value: string | null;
}

export interface TagEditorState {
  tags: Tags;
  /** False while a row has an error or misses its name or its value. */
  valid: boolean;
}

/** Names are stored lowercase (C3): the field shows the stored name as the user types. */
export const toTagName = (raw: string): string => raw.toLowerCase();

const isBlank = (row: TagRow): boolean => row.name.trim() === '' && row.value.trim() === '';

/**
 * The error of each field of each row, from the shared validators. A blank row
 * has none: it is ignored on save. A field left empty shows its error only once
 * the user has left it, so typing a name does not flag the value at once.
 */
export function tagRowErrors(rows: readonly TagRow[]): TagRowErrors[] {
  const seen = new Set<string>();
  return rows.map((row) => {
    if (isBlank(row)) return { name: null, value: null };
    const name = row.name.trim();
    let nameError: string | null = null;
    if (name === '') {
      nameError = row.nameTouched ? 'Add a name, or remove this tag.' : null;
    } else {
      nameError = validateTagName(name);
      if (!nameError && seen.has(name)) nameError = `The name "${name}" is used twice.`;
      seen.add(name);
    }
    let valueError: string | null = null;
    if (normalizeTagValue(row.value) === '') {
      valueError = row.valueTouched ? 'Add a value, or remove this tag.' : null;
    } else {
      valueError = validateTagValue(row.value, name || undefined);
    }
    return { name: nameError, value: valueError };
  });
}

/** The tags the rows describe, and whether they can be saved. */
export function tagRowsState(rows: readonly TagRow[]): TagEditorState {
  const errors = tagRowErrors(rows);
  let valid = true;
  const tags: Tags = {};
  rows.forEach((row, index) => {
    if (isBlank(row)) return;
    const name = row.name.trim();
    const value = normalizeTagValue(row.value);
    if (!name || !value || errors[index]!.name || errors[index]!.value) {
      valid = false;
      return;
    }
    tags[name] = value;
  });
  return { tags, valid };
}

/**
 * The names and values the workspace already uses, for the comboboxes. A
 * failed lookup leaves only the suggested names: tagging still works.
 */
export function useTagSuggestions() {
  const [summaries] = createResource(getTags);
  const loaded = (): TagSummary[] =>
    summaries.state === 'ready' || summaries.state === 'refreshing' ? (summaries.latest ?? []) : [];

  const names = createMemo<HeaderSuggestion[]>(() => {
    const seen = new Set<string>(SUGGESTED_TAG_NAMES);
    const out: HeaderSuggestion[] = SUGGESTED_TAG_NAMES.map((name) => ({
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
  /** The tags the editor starts from. Read once, when it mounts. */
  initial?: Tags | null;
  onChange: (state: TagEditorState) => void;
  disabled?: boolean;
  /** One row, no add or remove button: the bulk "Add tag" dialog. */
  single?: boolean;
  /** Prefix of the inputs' ids, unique per page. */
  idPrefix?: string;
  /** Placeholders of the two fields, when an example reads better than "name" and "value". */
  namePlaceholder?: string;
  valuePlaceholder?: string;
}

/**
 * Name and value rows for a key's tags. The name turns lowercase as the user
 * types and suggests user, project, client and team, then the names already in
 * use; the value suggests the values already used for that name.
 */
const TagEditor: Component<Props> = (props) => {
  const startRows = (): TagRow[] => {
    const rows = Object.entries(props.initial ?? {}).map(([name, value]) => ({ name, value }));
    return props.single && rows.length === 0 ? [{ name: '', value: '' }] : rows;
  };
  const [rows, setRows] = createSignal<TagRow[]>(startRows());
  const suggestions = useTagSuggestions();
  const errors = createMemo(() => tagRowErrors(rows()));
  const atLimit = () => rows().length >= MAX_TAGS_PER_KEY;
  const prefix = () => props.idPrefix ?? 'tags';

  createEffect(() => props.onChange(tagRowsState(rows())));

  // A key holds each name once: a row never suggests a name another row uses.
  const nameSuggestionsFor = (index: number): HeaderSuggestion[] => {
    const usedElsewhere = new Set(
      rows()
        .filter((_, i) => i !== index)
        .map((row) => row.name.trim())
        .filter(Boolean),
    );
    return suggestions.names().filter((s) => !usedElsewhere.has(s.value));
  };

  const updateRow = (index: number, patch: Partial<TagRow>) =>
    setRows((current) => current.map((row, i) => (i === index ? { ...row, ...patch } : row)));
  const addRow = () => {
    if (atLimit()) return;
    setRows((current) => [...current, { name: '', value: '' }]);
  };
  // Each row's fields carry its number, so a screen reader tells the rows apart.
  const rowLabel = (label: string, index: number) =>
    props.single ? label : `${label} ${index + 1}`;
  const removeRow = (index: number) => setRows((current) => current.filter((_, i) => i !== index));

  return (
    <div class="tag-editor">
      <Index each={rows()}>
        {(row, index) => (
          <div class="tag-editor__row">
            <div class="tag-editor__field">
              <HeaderComboBox
                id={`${prefix()}-name-${index}`}
                ariaLabel={rowLabel('Tag name', index)}
                value={row().name}
                normalize={toTagName}
                onInput={(name) => updateRow(index, { name })}
                onBlur={() => updateRow(index, { nameTouched: true })}
                suggestions={nameSuggestionsFor(index)}
                placeholder={props.namePlaceholder ?? 'name'}
                invalid={errors()[index]?.name != null}
                errorMessage={errors()[index]?.name ?? undefined}
                disabled={props.disabled}
                freeForm={false}
              />
            </div>
            <div class="tag-editor__field">
              <HeaderComboBox
                id={`${prefix()}-value-${index}`}
                ariaLabel={rowLabel('Tag value', index)}
                value={row().value}
                onInput={(value) => updateRow(index, { value })}
                onBlur={() => updateRow(index, { valueTouched: true })}
                suggestions={suggestions.values(row().name)}
                placeholder={props.valuePlaceholder ?? 'value'}
                invalid={errors()[index]?.value != null}
                errorMessage={errors()[index]?.value ?? undefined}
                disabled={props.disabled}
                freeForm={false}
              />
            </div>
            <Show when={!props.single}>
              <button
                type="button"
                class="tag-editor__remove"
                aria-label={`Remove tag ${row().name || index + 1}`}
                title="Remove tag"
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
        <div class="tag-editor__actions">
          <button
            type="button"
            class="btn btn--outline btn--sm"
            onClick={addRow}
            disabled={props.disabled || atLimit()}
          >
            Add tag
          </button>
          <Show when={atLimit()}>
            <span class="tag-editor__limit">A key holds {MAX_TAGS_PER_KEY} tags at most.</span>
          </Show>
        </div>
      </Show>
    </div>
  );
};

export default TagEditor;
