import {
  allowedModelKey,
  choiceRoute,
  choicesFor,
  modelUseId,
  modelUseRef,
  rankReplacements,
  replacedModel,
  suggestReplacement,
  type ModelReplacement,
  type ModelRouteUse,
  type ModelUse,
  type ModelUses,
  type RankedChoice,
  type ReplacementChoice,
  type ReplaceResult,
} from 'manifest-shared';
import { formatNumber } from './formatters.js';
import { routeUseText } from './model-product.js';
import { formatContext, formatTokenPrice, PAYMENT_LABELS } from './store-view.js';

/** What a use takes: the id of a choice, `NONE`, or `''` while nobody chose. */
export type ReplaceDraft = Record<string, string>;
export const NONE = 'none';

/** Where a key uses the model, in the words of its page. */
export function useText(use: ModelUse): string {
  if (use.where === 'named') {
    const count = use.requests ?? 0;
    return `Called by name as ${use.where_name}, ${formatNumber(count)} ${count === 1 ? 'request' : 'requests'} in 30 days`;
  }
  if (use.where === 'redirect') return `Requests for ${use.where_name} come here`;
  return routeUseText(use as ModelRouteUse);
}

export function choiceLabel(choice: ReplacementChoice): string {
  return `${choice.name} · ${choice.provider_name} · ${PAYMENT_LABELS[choice.authType]}`;
}

/** The models that can take the place of a use, best first: its key may use them. */
export function optionsFor(use: ModelUse, data: ModelUses): RankedChoice[] {
  const key = data.keys.find(({ name }) => name === use.key);
  const usable = key
    ? choicesFor(key, data.choices).filter((choice) => choice.item_id !== use.item_id)
    : [];
  return rankReplacements(replacedModel(use, data.choices), usable);
}

const price = (value: number | null) => (value === null ? null : formatTokenPrice(value));

/** One line made of facts: why a model can take the place of another, or what it lacks. */
export function choiceReason(
  from: ReplacementChoice | undefined,
  choice: ReplacementChoice,
): string {
  if (!from) return 'The replaced model is not listed any more: nothing to compare with.';
  const missing = [
    ...(from.output_modalities ?? []).filter((kind) => !choice.output_modalities?.includes(kind)),
    ...from.features.filter((feature) => !choice.features.includes(feature)),
  ];
  const parts: string[] = [];
  if (missing.length > 0) parts.push(`No ${missing.join(', ')}`);
  if ((from.context_window ?? 0) > (choice.context_window ?? 0)) {
    parts.push(
      `Reads ${formatContext(choice.context_window)} tokens, not ${formatContext(from.context_window)}`,
    );
  }
  if (parts.length === 0) parts.push('Does as much');
  if (choice.authType !== from.authType) parts.push(PAYMENT_LABELS[choice.authType]);
  const [was, now] = [price(from.compare_price), price(choice.compare_price)];
  if (was && now && was !== now) parts.push(`${now} per million tokens, not ${was}`);
  else if (was && now) parts.push('Same price');
  return parts.join(' · ');
}

/** What each use takes at first: the suggestion, or nothing chosen yet. */
export function initialDraft(data: ModelUses): ReplaceDraft {
  return Object.fromEntries(
    data.uses.map((use) => {
      const suggested = suggestReplacement(use, data);
      return [modelUseId(use), suggested ? allowedModelKey(suggested) : ''];
    }),
  );
}

/** Gives every use that can take it the same model. Answers how many could not. */
export function chooseForAll(
  data: ModelUses,
  draft: ReplaceDraft,
  value: string,
): {
  draft: ReplaceDraft;
  skipped: number;
} {
  const next = { ...draft };
  let skipped = 0;
  for (const use of data.uses) {
    const fits =
      value === NONE ||
      optionsFor(use, data).some(({ choice }) => allowedModelKey(choice) === value);
    if (fits) next[modelUseId(use)] = value;
    else skipped++;
  }
  return { draft: next, skipped };
}

export const unresolvedCount = (draft: ReplaceDraft) =>
  Object.values(draft).filter((value) => value === '').length;

/** The body of the replacement: every use, with what takes its place. */
export function replacementsOf(data: ModelUses, draft: ReplaceDraft): ModelReplacement[] {
  const byId = new Map(data.choices.map((choice) => [allowedModelKey(choice), choice]));
  return data.uses.map((use) => {
    const value = draft[modelUseId(use)];
    const choice = value && value !== NONE ? byId.get(value) : undefined;
    return { ...modelUseRef(use), to: choice ? choiceRoute(choice) : null };
  });
}

/** What happens to a use left with no model. */
export function noneText(use: ModelUse): string {
  if (use.where === 'named') return 'Its requests keep asking for this model.';
  if (use.where === 'redirect') return `Requests for ${use.where_name} ask for it again.`;
  return use.role === 'primary'
    ? 'Its first fallback takes its place.'
    : 'It leaves the fallbacks.';
}

/** "2 uses of GPT-4o replaced": what the toast says once it is done. */
export function replacedText(name: string, result: ReplaceResult): string {
  // A name left with no replacement keeps asking for the model: nothing changed for it.
  const count = result.changes.filter((change) => change.to || change.where !== 'named').length;
  const parts = [`${count} ${count === 1 ? 'use' : 'uses'} of ${name} replaced`];
  const doubles = result.changes.filter((change) => change.duplicate).length;
  if (doubles > 0) {
    parts.push(`${doubles} already in ${doubles === 1 ? 'its rule' : 'their rules'}, not repeated`);
  }
  const reset = result.changes.filter((change) => change.params_reset).length;
  if (reset > 0) parts.push(`${reset} back to the default parameters`);
  return parts.join('. ');
}
