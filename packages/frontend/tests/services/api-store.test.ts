import { beforeEach, expect, it, vi } from 'vitest';

const fetchJson = vi.fn();
const fetchMutate = vi.fn();
vi.mock('../../src/services/api/core.js', () => ({
  fetchJson: (path: string) => fetchJson(path),
  fetchMutate: (...args: unknown[]) => fetchMutate(...args),
}));

import {
  changeModelSelection,
  getModelKeys,
  getStoreModels,
  getStoreUsage,
} from '../../src/services/api/store';

beforeEach(() => vi.clearAllMocks());

it('reads the models and their usage', async () => {
  fetchJson.mockResolvedValue({ models: [{ id: 'a' }] });
  expect(await getStoreModels()).toEqual([{ id: 'a' }]);
  expect(await getStoreUsage()).toEqual({ models: [{ id: 'a' }] });
  expect(fetchJson.mock.calls).toEqual([['/models'], ['/models/usage']]);
});

it('reads the keys of a model', async () => {
  fetchJson.mockResolvedValue({ keys: [{ name: 'hermes' }] });
  expect(await getModelKeys('acme/a b')).toEqual([{ name: 'hermes' }]);
  expect(fetchJson).toHaveBeenCalledWith('/models/acme/a%20b/keys');
});

it('changes the models of connections in one request', async () => {
  const changes = [{ connection_id: 'c1', activate: ['gpt-5'] }];
  await changeModelSelection(changes);
  expect(fetchMutate).toHaveBeenCalledWith('/models/selection', {
    method: 'PATCH',
    // Without it the server reads an empty body.
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ changes }),
  });
});
