import type { AuthType } from './auth-types';

/** The windows the usage of a model can be read over. */
export const MODEL_OVERVIEW_RANGES = ['24h', '7d', '30d'] as const;
export type ModelOverviewRange = (typeof MODEL_OVERVIEW_RANGES)[number];

export interface ModelOverviewTotals {
  /** Provider attempts that ended, whatever their result. */
  attempts: number;
  succeeded: number;
  tokens: number;
  /** Dollars spent through API keys. Null when nothing was paid per use. */
  cost_usd: number | null;
}

export interface ModelOverviewKey extends ModelOverviewTotals {
  /** The key's name, as its requests carry it. */
  name: string;
  last_used_at: string;
}

export interface ModelOverviewConnection extends ModelOverviewTotals {
  /** Null for attempts recorded without their connection. */
  connection_id: string | null;
  provider: string;
  auth_type: AuthType;
}

/** One point in time of a chart: `hour` or `date`, then a number per key. */
export type ModelOverviewPoint = Record<string, number | string>;

/**
 * What the account did with one model over a window: totals, each key, each
 * connection, and a series per key for the charts.
 */
export interface ModelOverview {
  range: ModelOverviewRange;
  totals: ModelOverviewTotals;
  keys: ModelOverviewKey[];
  connections: ModelOverviewConnection[];
  series: {
    keys: string[];
    attempts: ModelOverviewPoint[];
    tokens: ModelOverviewPoint[];
    cost: ModelOverviewPoint[];
  };
}
