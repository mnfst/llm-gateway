import { describe, expect, it } from 'vitest';
import {
  connectionReliability,
  removedConnections,
  removedSummary,
} from '../../src/services/connection-reliability';
import type { ProviderReliabilityRow } from '../../src/services/api/analytics';

const row = (over: Partial<ProviderReliabilityRow>): ProviderReliabilityRow => ({
  provider: 'openai',
  auth_type: 'api_key',
  key_label: 'Default',
  connection_id: null,
  removed_at: null,
  provider_name: null,
  attempts: 0,
  failed: 0,
  succeeded: 0,
  cost_usd: null,
  ...over,
});

const ROWS = [
  // The live connection, by its id.
  row({ connection_id: 'live', attempts: 10, failed: 1, succeeded: 9, cost_usd: 2 }),
  // Attempts recorded before the id was stored: they go by the name.
  row({ attempts: 5, failed: 0, succeeded: 5, cost_usd: null }),
  // A removed connection that had the same name.
  row({
    connection_id: 'old',
    removed_at: '2026-12-20T10:00:00.000Z',
    attempts: 40,
    failed: 4,
    succeeded: 36,
    cost_usd: 8,
  }),
  row({
    connection_id: 'old',
    removed_at: '2026-12-20T10:00:00.000Z',
    key_label: 'Default',
    attempts: 2,
    failed: 2,
    succeeded: 0,
    cost_usd: 0.5,
  }),
  row({
    provider: 'custom:cp',
    connection_id: 'lab',
    removed_at: '2026-12-24T10:00:00.000Z',
    provider_name: 'Lab',
    key_label: '',
    attempts: 1,
    succeeded: 1,
  }),
];

describe('connectionReliability', () => {
  it('counts a live connection by its id and by its name for older attempts only', () => {
    expect(
      connectionReliability(ROWS, 'openai', 'api_key', { id: 'live', label: 'Default' }),
    ).toMatchObject({ attempts: 15, failed: 1, succeeded: 14, cost_usd: 2 });
  });

  it('gives a connection made again under a removed name none of its history', () => {
    const fresh = [
      row({ connection_id: 'old', removed_at: '2026-12-20T10:00:00.000Z', attempts: 3 }),
    ];
    expect(connectionReliability(fresh, 'openai', 'api_key', { id: 'new', label: 'Default' })).toBe(
      undefined,
    );
    expect(connectionReliability(undefined, 'openai', 'api_key', { id: 'new' })).toBeUndefined();
  });

  it('adds a cost to a sum that had none', () => {
    const rows = [row({ attempts: 1 }), row({ attempts: 1, cost_usd: 3 })];
    expect(connectionReliability(rows, 'openai', 'api_key', { id: 'x' })!.cost_usd).toBe(3);
  });
});

describe('removedConnections', () => {
  it('lists each removed connection once, the latest removal first', () => {
    expect(removedConnections(ROWS)).toEqual([
      expect.objectContaining({ id: 'lab', label: 'Default', provider_name: 'Lab', attempts: 1 }),
      expect.objectContaining({ id: 'old', attempts: 42, failed: 6, succeeded: 36, cost_usd: 8.5 }),
    ]);
    expect(removedConnections(undefined)).toEqual([]);
  });

  it('keeps the totals whole: what is shown plus what the line counts is every attempt', () => {
    const all = ROWS.reduce((sum, r) => sum + r.attempts, 0);
    const live = connectionReliability(ROWS, 'openai', 'api_key', { id: 'live' })!.attempts;
    expect(live + removedSummary(removedConnections(ROWS)).attempts).toBe(all);
  });
});

describe('removedSummary', () => {
  it('sums the connections, their attempts and the dollars known', () => {
    expect(removedSummary(removedConnections(ROWS))).toEqual({
      count: 2,
      attempts: 43,
      cost_usd: 8.5,
    });
    expect(removedSummary([])).toEqual({ count: 0, attempts: 0, cost_usd: null });
  });
});
