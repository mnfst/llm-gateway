import {
  MAX_LABELS_PER_KEY,
  findKeyLabelOutsideAllowed,
  formatLabel,
  type AllowedLabels,
  type Labels,
} from 'manifest-shared';

/** A key's labels after a bulk write: `set` first, then `unset`. */
export function applyLabelChanges(current: Labels, set?: Labels, unset?: string[]): Labels {
  const next: Labels = { ...current, ...(set ?? {}) };
  for (const name of unset ?? []) delete next[name];
  return next;
}

/**
 * The save rules of a key's labels, as a sentence that names the key, or null.
 * C2: at most 10 labels. C5: a label on a restricted name must be allowed.
 */
export function keyLabelsError(
  keyName: string,
  labels: Labels,
  allowed: AllowedLabels,
): string | null {
  const count = Object.keys(labels).length;
  if (count > MAX_LABELS_PER_KEY) {
    return `Key "${keyName}" would hold ${count} labels. A key holds at most ${MAX_LABELS_PER_KEY}.`;
  }
  const refused = findKeyLabelOutsideAllowed(labels, allowed);
  if (refused) {
    return `Key "${keyName}" carries ${formatLabel(refused.name, refused.value ?? '')}, but ${refused.value ?? ''} is not among the allowed values of ${refused.name}: ${refused.allowed.join(', ')}.`;
  }
  return null;
}
