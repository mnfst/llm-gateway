import { expect, it, vi } from 'vitest';

const fetchJson = vi.fn();
vi.mock('../../src/services/api/core.js', () => ({ fetchJson: (path: string) => fetchJson(path) }));

import { getStoreModels, getStoreUsage } from '../../src/services/api/store';

it('reads the models and their usage', async () => {
  fetchJson.mockResolvedValue({ models: [{ id: 'a' }] });
  expect(await getStoreModels()).toEqual([{ id: 'a' }]);
  expect(await getStoreUsage()).toEqual({ models: [{ id: 'a' }] });
  expect(fetchJson.mock.calls).toEqual([['/models'], ['/models/usage']]);
});
