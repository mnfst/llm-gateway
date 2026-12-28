import { createMemo, createSignal, type Accessor } from 'solid-js';
import {
  allowedModelKey,
  lostUses,
  modelUseId,
  suggestReplacement,
  type ModelAccess,
  type ModelFix,
  type ModelUse,
  type ModelUses,
} from 'manifest-shared';
import { replacementsOf, type ReplaceDraft } from './model-replace.js';

export interface ModelImpact {
  /** The uses the draft leaves without their model, before anyone chose. */
  lost: Accessor<ModelUse[]>;
  /** The account as the draft leaves it, to pick a replacement from. */
  after: Accessor<ModelUses | undefined>;
  /** What each lost use takes: the suggestion until someone changes it. */
  value: (use: ModelUse) => string;
  choose: (use: ModelUse, value: string) => void;
  /** Lost uses nobody looked at yet, or with no model chosen: Save waits for none. */
  issues: Accessor<number>;
  /** The person went through the list: every use shown is settled. */
  review: () => void;
  /** What the save sends for the lost uses. */
  fix: () => ModelFix;
  reset: () => void;
}

/**
 * What a draft of models breaks, and what takes the place of what it breaks.
 * `uses` is every use of the account; `access` the account once the draft is
 * saved. Without the uses (they failed to load), it sees nothing, and the
 * server still refuses a change that breaks a route.
 */
export function createModelImpact(
  uses: Accessor<ModelUses | undefined>,
  access: Accessor<ModelAccess | undefined>,
): ModelImpact {
  const [draft, setDraft] = createSignal<ReplaceDraft>({});
  const [reviewed, setReviewed] = createSignal<ReadonlySet<string>>(new Set());
  const after = createMemo(() => {
    const [all, next] = [uses(), access()];
    return all && next ? { ...all, keys: next.keys, choices: next.choices } : undefined;
  });
  const lost = createMemo(() => {
    const [all, next] = [uses(), after()];
    return all && next ? lostUses(all.uses, all, next) : [];
  });
  const value = (use: ModelUse) => {
    const chosen = draft()[modelUseId(use)];
    if (chosen !== undefined) return chosen;
    const suggested = suggestReplacement(use, after()!);
    return suggested ? allowedModelKey(suggested) : '';
  };
  const values = () => Object.fromEntries(lost().map((use) => [modelUseId(use), value(use)]));
  return {
    lost,
    after,
    value,
    choose: (use, chosen) => setDraft((current) => ({ ...current, [modelUseId(use)]: chosen })),
    issues: () =>
      lost().filter((use) => !reviewed().has(modelUseId(use)) || value(use) === '').length,
    review: () => setReviewed(new Set<string>([...reviewed(), ...lost().map(modelUseId)])),
    fix: () => {
      if (lost().length === 0) return {};
      return { replacements: replacementsOf({ ...after()!, uses: lost() }, values()) };
    },
    reset: () => {
      setDraft({});
      setReviewed(new Set<string>());
    },
  };
}

/** Who loses what, in one line: "hermes uses 1, atlas uses 2". */
export function lostText(uses: readonly ModelUse[], names: ReadonlyMap<string, string>): string {
  const counts = new Map<string, number>();
  for (const { key } of uses) counts.set(key, (counts.get(key) ?? 0) + 1);
  return [...counts].map(([key, count]) => `${names.get(key) ?? key} uses ${count}`).join(', ');
}

export function issuesLabel(count: number): string {
  return `Fix ${count} ${count === 1 ? 'issue' : 'issues'}`;
}
