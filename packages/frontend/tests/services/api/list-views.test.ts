import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { getListView, resetListView, saveListView } from '../../../src/services/api/list-views.js';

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
  it('reads the saved columns of a list', async () => {
    mockFetch.mockResolvedValue(json({ list: 'keys', columns: [{ id: 'key' }] }));
    await expect(getListView('keys')).resolves.toEqual([{ id: 'key' }]);
    expect(String(mockFetch.mock.calls[0]![0])).toContain('/api/v1/list-views/keys');
  });

  it('reads null while the list shows its default columns', async () => {
    mockFetch.mockResolvedValue(json({ list: 'requests', columns: null }));
    await expect(getListView('requests')).resolves.toBeNull();
  });

  it('saves the columns of a list', async () => {
    mockFetch.mockResolvedValue(json({ list: 'keys', columns: [{ id: 'key', label: 'Name' }] }));
    await saveListView('keys', [{ id: 'key', label: 'Name' }]);
    const [url, init] = mockFetch.mock.calls[0]!;
    expect(String(url)).toContain('/api/v1/list-views/keys');
    expect(init.method).toBe('PUT');
    expect(JSON.parse(init.body)).toEqual({ columns: [{ id: 'key', label: 'Name' }] });
  });

  it('resets a list to its default columns', async () => {
    mockFetch.mockResolvedValue(json({ list: 'keys', columns: null }));
    await resetListView('keys');
    const [url, init] = mockFetch.mock.calls[0]!;
    expect(String(url)).toContain('/api/v1/list-views/keys');
    expect(init.method).toBe('DELETE');
  });
});
