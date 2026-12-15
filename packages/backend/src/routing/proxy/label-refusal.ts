import { formatLabel, LABELS_HEADER, type RefusedLabel } from 'manifest-shared';

/**
 * The variables of M205 (C5) for a refused label: the allowed values, and what
 * the request sent, or that it sent no value for the restricted name.
 */
export function labelRefusedVars(refused: RefusedLabel): Record<string, string> {
  const detail =
    refused.value === null
      ? `The request sent no ${refused.name}. Add it with the ${LABELS_HEADER} header.`
      : `The request sent ${formatLabel(refused.name, refused.value)}.`;
  return { name: refused.name, allowed: refused.allowed.join(', '), detail };
}
