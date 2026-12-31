import { beforeEach, expect, it, vi } from 'vitest';

const fetchJson = vi.fn();
const fetchMutate = vi.fn();
vi.mock('../../src/services/api/core.js', () => ({
  fetchJson: (...args: unknown[]) => fetchJson(...args),
  fetchMutate: (...args: unknown[]) => fetchMutate(...args),
}));

import {
  changeModelSelection,
  getConnectionModels,
  saveConnectionModels,
  getModelKeys,
  getModelOverview,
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

it('reads the usage of a model, for a connection and a key if asked', async () => {
  fetchJson.mockResolvedValue({ range: '7d' });
  expect(await getModelOverview('acme/a b', { range: '7d' })).toEqual({ range: '7d' });
  await getModelOverview('acme/a', {
    range: '24h',
    provider: 'openai',
    auth_type: 'api_key',
    connection: 'c 1',
    agent: 'k',
  });
  expect(fetchJson.mock.calls).toEqual([
    ['/models/acme/a%20b/overview?range=7d'],
    ['/models/acme/a/overview?range=24h&provider=openai&auth_type=api_key&connection=c+1&agent=k'],
  ]);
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

it('reads the models of a connection fresh, and saves a choice', async () => {
  await getConnectionModels('c 1');
  expect(fetchJson).toHaveBeenLastCalledWith('/providers/connections/c%201/models', undefined, {
    cache: false,
  });
  await saveConnectionModels('c1', null);
  expect(fetchMutate).toHaveBeenLastCalledWith('/providers/connections/c1/models', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: '{"models":null}',
  });
});

it('reads the uses of a model, replaces them and undoes it', async () => {
  const { getModelUses, replaceModel, undoReplace } = await import('../../src/services/api/store');
  fetchJson.mockResolvedValue({ uses: [] });
  await getModelUses({ model: 'openai/gpt 5', agent: undefined });
  expect(fetchJson).toHaveBeenLastCalledWith('/models/usages?model=openai%2Fgpt+5', undefined, {
    cache: false,
  });
  await replaceModel([]);
  expect(fetchMutate).toHaveBeenLastCalledWith('/models/replace', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: '{"replacements":[]}',
  });
  await undoReplace({ rules: [], redirects: [] });
  expect(fetchMutate.mock.lastCall![0]).toBe('/models/replace/undo');
});

it('removes a connection with what replaces its uses, and erases its history', async () => {
  const { removeConnection, eraseConnectionHistory } = await import('../../src/services/api/store');
  await removeConnection('c 1');
  expect(fetchMutate).toHaveBeenLastCalledWith('/providers/connections/c%201', {
    method: 'DELETE',
    headers: { 'Content-Type': 'application/json' },
    body: '{}',
  });
  await removeConnection('c1', { replace_with: null });
  expect(fetchMutate.mock.lastCall?.[1].body).toBe('{"replace_with":null}');
  await eraseConnectionHistory('c 1');
  expect(fetchMutate).toHaveBeenLastCalledWith(
    '/providers/connections/c%201/history?confirm=true',
    { method: 'DELETE' },
  );
});
