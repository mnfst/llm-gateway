import { A } from '@solidjs/router';
import { For, Show, type Component } from 'solid-js';
import { TagChips } from './TagChip.jsx';
import { COMPACT_COLUMNS, type MessageColumnKey } from './message-table-types.js';
import { keyIcon } from '../services/key-icon.js';
import type { TagPairDetail } from '../services/api/tags.js';
import { ApiError } from '../services/api/core.js';
import { toggleScrollFade } from '../services/scroll-fade.js';
import '../styles/tag-filter.css';

/** The Overview's range key: the tag page opens in the range the user last chose there. */
export const TAG_PAGE_RANGE_STORAGE_KEY = 'manifest_global_range';
export const RANGE_OPTIONS = [
  { label: 'Last 24 hours', value: '24h' },
  { label: 'Last 7 days', value: '7d' },
  { label: 'Last 30 days', value: '30d' },
  { label: 'Last 90 days', value: '90d' },
  { label: 'Last 365 days', value: '365d' },
];
export const VALID_RANGES = new Set(RANGE_OPTIONS.map((option) => option.value));
export const PRO_RANGES = new Set(['30d', '90d', '365d']);

/** The range options, a range the plan locks disabled with a "PRO" badge. */
export function rangeOptionsFor(isLocked: (range: string) => boolean) {
  return RANGE_OPTIONS.map((option) =>
    isLocked(option.value)
      ? {
          ...option,
          disabled: true,
          badge: (
            <span class="pro-range-badge" aria-label="Pro plan required">
              PRO
            </span>
          ),
        }
      : option,
  );
}

export function loadRange(): string {
  try {
    const stored = localStorage.getItem(TAG_PAGE_RANGE_STORAGE_KEY);
    if (stored && VALID_RANGES.has(stored)) return stored;
  } catch {
    /* storage blocked: use the default */
  }
  return '7d';
}

/** The API's sentence for a failed call, or the error's own text. */
export function errorMessage(err: unknown): string {
  if (err instanceof ApiError) return err.detail;
  return err instanceof Error ? err.message : String(err);
}

export interface OverviewSummary {
  summary: {
    tokens_today: { value: number; trend_pct: number };
    cost_today: { value: number; trend_pct: number };
    messages: { value: number; trend_pct: number };
  };
}

export type Series = { agents: string[]; timeseries: Array<Record<string, number | string>> };
export type UsageSeries = { tokenUsage: Series; messageUsage: Series; costUsage: Series };

/** Recent requests show which key sent each one, like the Overview panel. */
export const RECENT_COLUMNS: MessageColumnKey[] = (() => {
  const at = COMPACT_COLUMNS.indexOf('model');
  return [...COMPACT_COLUMNS.slice(0, at), 'agent', ...COMPACT_COLUMNS.slice(at)];
})();

/** The keys that carry the pair, with their own tags. */
export const TagPageKeys: Component<{
  title: string;
  keys: TagPairDetail['keys'];
  platformLookup: (
    name: string,
  ) => { platform: string | null; category: string | null } | undefined;
}> = (props) => (
  <div class="panel scroll-panel" style="margin-bottom: 24px;">
    <div class="panel__title">Keys with this tag</div>
    <Show
      when={props.keys.length > 0}
      fallback={
        <p class="tag-page__empty tag-page__empty--panel" data-testid="tag-page-no-keys">
          No key carries {props.title} anymore. Its past requests keep it.
        </p>
      }
    >
      <div class="scroll-panel__body" onScroll={toggleScrollFade}>
        <table class="data-table" data-testid="tag-page-keys">
          <thead>
            <tr>
              <th>Key</th>
              <th>Tags</th>
            </tr>
          </thead>
          <tbody>
            <For each={props.keys}>
              {(key) => (
                <tr>
                  <td>
                    <A
                      href={`/keys/${encodeURIComponent(key.agent_name)}`}
                      class="tag-page__key-link"
                    >
                      <img
                        src={keyIcon(
                          props.platformLookup(key.agent_name)?.platform,
                          props.platformLookup(key.agent_name)?.category,
                        )}
                        alt=""
                        width="20"
                        height="20"
                        class="platform-icon"
                      />
                      {key.display_name || key.agent_name}
                    </A>
                  </td>
                  <td class="workspace-table__tags">
                    <TagChips tags={key.tags} />
                  </td>
                </tr>
              )}
            </For>
          </tbody>
        </table>
      </div>
    </Show>
  </div>
);

/**
 * An invalid pair: the shared validator's sentence and no API call, or the
 * sentence of a 400 answer.
 */
export const InvalidTag: Component<{ problem: string }> = (props) => (
  <div class="empty-state tag-filter-problem" role="alert" data-testid="tag-page-invalid">
    <div class="empty-state__title">Invalid tag</div>
    <p class="tag-filter-problem__message">{props.problem}</p>
    <A href="/overview" class="btn btn--outline btn--sm">
      Back to Overview
    </A>
  </div>
);

/** The 404 state: nothing uses the pair yet. */
export const TagNotFound: Component<{ title: string }> = (props) => (
  <div class="empty-state" data-testid="tag-page-not-found">
    <div class="empty-state__title">Tag not found</div>
    <p>No request or key uses {props.title} yet.</p>
    <A href="/keys" class="btn btn--outline btn--sm" style="margin-top: var(--gap-md);">
      Go to keys
    </A>
  </div>
);
