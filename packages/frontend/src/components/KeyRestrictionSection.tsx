import { createEffect, createResource, createSignal, Index, Show, type Component } from 'solid-js';
import { LABELS_HEADER, validateAllowedLabels, type AllowedLabels } from 'manifest-shared';
import { toast } from '../services/toast-store.js';
import { getAgentInfo, updateAgent } from '../services/api.js';

/** One restricted name and its allowed values, as typed ("demo, other"). */
interface RestrictionRow {
  name: string;
  values: string;
}

function rowsFrom(allowed: AllowedLabels | undefined): RestrictionRow[] {
  return Object.entries(allowed ?? {})
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([name, values]) => ({ name, values: values.join(', ') }));
}

/**
 * The map PATCH sends, or the sentence that says what is wrong. A row with
 * neither a name nor values is ignored; every other problem is named.
 */
export function readRestrictions(
  rows: RestrictionRow[],
): { allowed: AllowedLabels } | { error: string } {
  const allowed: AllowedLabels = {};
  for (const row of rows) {
    const name = row.name.trim();
    const values = row.values
      .split(',')
      .map((value) => value.trim())
      .filter((value) => value.length > 0);
    if (!name && values.length === 0) continue;
    if (!name) return { error: 'Add a name, or remove this row.' };
    if (Object.hasOwn(allowed, name)) return { error: `The name "${name}" is used twice.` };
    if (values.length === 0) return { error: `Add at least one allowed value for "${name}".` };
    allowed[name] = values;
  }
  const problem = validateAllowedLabels(allowed);
  return problem ? { error: problem } : { allowed };
}

/**
 * "Restrict this key to some labels" (C5): for each restricted name, the
 * request's value, from the key or the header, must be one of the allowed
 * values, or the proxy refuses it with M205. Saves the whole map through
 * PATCH allowed_labels.
 */
const KeyRestrictionSection: Component<{ agentName: string }> = (props) => {
  const [agent, { refetch }] = createResource(() => props.agentName, getAgentInfo);
  const [rows, setRows] = createSignal<RestrictionRow[]>([]);
  const [error, setError] = createSignal<string | null>(null);
  const [saving, setSaving] = createSignal(false);

  createEffect(() => {
    if (agent.error) return;
    const info = agent();
    if (info) setRows(rowsFrom(info.allowed_labels));
  });

  const updateRow = (index: number, patch: Partial<RestrictionRow>) => {
    setRows((current) => current.map((row, i) => (i === index ? { ...row, ...patch } : row)));
    setError(null);
  };
  const removeRow = (index: number) => {
    setRows((current) => current.filter((_, i) => i !== index));
    setError(null);
  };

  const save = async () => {
    const result = readRestrictions(rows());
    if ('error' in result) {
      setError(result.error);
      return;
    }
    setSaving(true);
    try {
      await updateAgent(props.agentName, { allowed_labels: result.allowed });
      setError(null);
      toast.success('Restrictions saved');
      await refetch();
    } catch (err) {
      // fetchMutate already toasts the API sentence; keep it under the form too.
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      class="panel key-restriction"
      style="margin-top: var(--gap-lg);"
      data-testid="key-restriction"
    >
      <div class="panel__title">Restrict this key to some labels</div>
      <p class="key-restriction__desc">
        For each name below, a request must carry one of the allowed values, set on the key or sent
        in the {LABELS_HEADER} header. Any other value, or no value, is refused with error M205.
      </p>
      <Show
        when={rows().length > 0}
        fallback={<p class="key-restriction__empty">This key accepts any label.</p>}
      >
        <div class="key-restriction__rows">
          {/* Index keeps each input mounted while its row object changes. */}
          <Index each={rows()}>
            {(row, index) => (
              <div class="key-restriction__row">
                <input
                  class="modal-card__input key-restriction__name"
                  type="text"
                  placeholder="Name, e.g. project"
                  aria-label="Restricted name"
                  value={row().name}
                  onInput={(e) => updateRow(index, { name: e.currentTarget.value.toLowerCase() })}
                />
                <input
                  class="modal-card__input key-restriction__values"
                  type="text"
                  placeholder="Allowed values, separated by commas"
                  aria-label={`Allowed values of ${row().name || 'this name'}`}
                  value={row().values}
                  onInput={(e) => updateRow(index, { values: e.currentTarget.value })}
                />
                <button
                  class="btn btn--ghost btn--sm"
                  type="button"
                  onClick={() => removeRow(index)}
                >
                  Remove
                </button>
              </div>
            )}
          </Index>
        </div>
      </Show>
      <Show when={error()}>
        <p class="key-restriction__error" role="alert">
          {error()}
        </p>
      </Show>
      <div class="key-restriction__actions">
        <button
          class="btn btn--outline btn--sm"
          type="button"
          onClick={() => {
            setRows((current) => [...current, { name: '', values: '' }]);
            setError(null);
          }}
        >
          Add a name
        </button>
        <button
          class="btn btn--primary btn--sm"
          type="button"
          disabled={saving() || agent.loading}
          onClick={save}
        >
          {saving() ? <span class="spinner" /> : 'Save restrictions'}
        </button>
      </div>
    </div>
  );
};

export default KeyRestrictionSection;
