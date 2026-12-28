import {
  allowedModelKey,
  type AllowedModel,
  type KeyLimit,
  type KeyLimits,
  type ModelItem,
} from 'manifest-shared';
import { changeKeyLimits, getModelKeys } from './api/store.js';
import type { ChoiceRow } from './model-choice.js';
import type { Panel } from './panel.js';
import { PROVIDERS } from './providers.js';
import { PAYMENT_LABELS } from './store-view.js';
import { toast } from './toast-store.js';

export const keyCount = (count: number) => `${count} ${count === 1 ? 'key' : 'keys'}`;

/** What a limit panel starts from: the limit the keys share, or all they use when they differ. */
export function sharedLimit(keys: readonly KeyLimit[]): {
  allowed: AllowedModel[] | null;
  mixed: boolean;
} {
  const lists = keys.map(({ allowed }) => allowed && allowed.map(allowedModelKey).sort());
  const mixed = lists.some((list) => JSON.stringify(list) !== JSON.stringify(lists[0]));
  return {
    allowed: mixed
      ? keys.flatMap(({ allowed, routed }) => allowed ?? routed)
      : (keys[0]?.allowed ?? null),
    mixed,
  };
}

/** The models to choose from: the active ones, and the ones a limit still names. */
export function limitRows(
  { keys, models }: KeyLimits,
  items: readonly ModelItem[],
  on: ReadonlySet<string> | null,
): ChoiceRow[] {
  const byOffer = new Map(
    items.flatMap((item) =>
      item.offers.map((offer) => [
        allowedModelKey({
          provider: offer.provider,
          authType: offer.auth_type,
          model: offer.model,
        }),
        { item, provider: offer.provider_name },
      ]),
    ),
  );
  const named = new Set(keys.flatMap(({ allowed }) => (allowed ?? []).map(allowedModelKey)));
  return models
    .map((model) => {
      const id = allowedModelKey(model);
      const found = byOffer.get(id);
      const provider =
        found?.provider ??
        PROVIDERS.find((known) => known.id === model.provider)?.name ??
        model.provider;
      return {
        id,
        name: found?.item.name ?? model.name,
        active: model.active,
        is_new: false,
        item: found?.item,
        facts: model.active
          ? `${provider} · ${PAYMENT_LABELS[model.authType]}`
          : 'Turned off in the account',
      };
    })
    .filter((row) => row.active || named.has(row.id))
    .sort(
      (a, b) =>
        Number(!!on?.has(b.id)) - Number(!!on?.has(a.id)) ||
        a.name.localeCompare(b.name) ||
        a.facts.localeCompare(b.facts),
    );
}

/** Gives each key the limit it had. */
export async function restoreLimits(keys: readonly KeyLimit[]): Promise<void> {
  const groups = new Map<string, KeyLimit[]>();
  for (const key of keys) {
    const id = JSON.stringify(key.allowed);
    groups.set(id, [...(groups.get(id) ?? []), key]);
  }
  await Promise.all(
    [...groups.values()].map((group) =>
      // An undo puts back the limits as they were, whatever the routes use since.
      changeKeyLimits(
        group.map(({ name }) => name),
        { models: group[0]!.allowed },
        { without_replacement: true },
      ),
    ),
  );
}

interface NewModels {
  message: string;
  /** One of the models turned on; none when nothing was. */
  itemId: string | undefined;
  share: ShareTarget;
  panel: Panel;
  undo?: () => void;
}

/** Models of one connection to add to limited keys. */
export interface ShareTarget {
  connectionId: string;
  models: string[];
}

export const shareView = ({ connectionId, models }: ShareTarget) =>
  `${connectionId}:${models.join(',')}`;

export function readShareView(id: string): ShareTarget {
  const cut = id.indexOf(':');
  return { connectionId: id.slice(0, cut), models: id.slice(cut + 1).split(',') };
}

/** Says that models are on, and which keys get them: a limited key never does by itself. */
export async function announceModels(news: NewModels): Promise<void> {
  const keys = news.itemId ? await getModelKeys(news.itemId).catch(() => []) : [];
  const left = keys.filter((key) => key.limited && !key.can_use).length;
  const undo = news.undo ? [{ label: 'Undo', run: news.undo }] : [];
  if (left === 0) {
    toast.success(news.message, undefined, ...undo);
    return;
  }
  const using = keys.filter((key) => key.can_use).length;
  const them = news.share.models.length === 1 ? 'it' : 'them';
  const now = using > 0 ? `${keyCount(using)} can use ${them} now, ` : '';
  toast.success(
    `${news.message}. ${now}${left} limited ${left === 1 ? 'key is' : 'keys are'} unchanged.`,
    undefined,
    { label: 'Add…', run: () => news.panel.show('share', shareView(news.share)) },
    ...undo,
  );
}
