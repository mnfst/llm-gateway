import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  changeListView,
  getListView,
  resetListView,
} from '../../../src/services/api/list-views.js';

vi.mock('../../../src/services/toast-store.js', () => ({
  toast: { error: vi.fn(), success: vi.fn(), warning: vi.fn() },
}));

const mockFetch = vi.fn();
const json = (body: unknown) => ({
  ok: true,
  status: 200,
  headers: new Headers({ 'content-type': 'application/json' }),
  json: async () => body,
  text: async () => JSON.stringify(body),
});

beforeEach(() => {
  vi.stubGlobal('fetch', mockFetch);
  vi.stubGlobal('location', { origin: 'http://localhost:3000' });
  mockFetch.mockReset();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('list views api', () => {
  it('reads what the account arranged on a list', async () => {
    const saved = { columns: [{ id: 'key' }], hidden: ['tags'] };
    mockFetch.mockResolvedValue(json({ list: 'keys', saved, columns: [], hidden: [] }));
    await expect(getListView('keys')).resolves.toEqual(saved);
    expect(String(mockFetch.mock.calls[0]![0])).toContain('/api/v1/list-views/keys');
  });

  it('reads null while nobody arranged the list', async () => {
    mockFetch.mockResolvedValue(json({ list: 'requests', saved: null }));
    await expect(getListView('requests')).resolves.toBeNull();
  });

  it('sends one change of the columns', async () => {
    mockFetch.mockResolvedValue(json({ list: 'keys', saved: null }));
    await changeListView('keys', { action: 'rename', column: 'key', label: 'Name' });
    const [url, init] = mockFetch.mock.calls[0]!;
    expect(String(url)).toContain('/api/v1/list-views/keys');
    expect(init.method).toBe('PATCH');
    expect(JSON.parse(init.body)).toEqual({ action: 'rename', column: 'key', label: 'Name' });
  });

  it('resets a list', async () => {
    mockFetch.mockResolvedValue(json({ list: 'keys', saved: null }));
    await resetListView('keys');
    const [url, init] = mockFetch.mock.calls[0]!;
    expect(String(url)).toContain('/api/v1/list-views/keys');
    expect(init.method).toBe('DELETE');
  });
});
