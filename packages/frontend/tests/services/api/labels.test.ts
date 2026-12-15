import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { bulkUpdateLabels, getLabelValue, getLabels } from '../../../src/services/api/labels.js';
import * as api from '../../../src/services/api.js';

vi.mock('../../../src/services/toast-store.js', () => ({
  toast: { error: vi.fn(), success: vi.fn(), warning: vi.fn() },
}));

const mockFetch = vi.fn();

beforeEach(() => {
  vi.stubGlobal('fetch', mockFetch);
  vi.stubGlobal('location', { origin: 'http://localhost:3000' });
  mockFetch.mockReset();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('labels api', () => {
  it('re-exports the label calls from the api barrel', () => {
    expect(api.getLabels).toBe(getLabels);
    expect(api.bulkUpdateLabels).toBe(bulkUpdateLabels);
  });

  it('reads GET /api/v1/labels', async () => {
    const payload = [
      {
        name: 'team',
        value_count: 1,
        values: [{ value: 'growth', key_count: 1, last_seen_at: null }],
      },
    ];
    mockFetch.mockResolvedValueOnce({ ok: true, json: () => Promise.resolve(payload) });
    await expect(getLabels()).resolves.toEqual(payload);
    expect(String(mockFetch.mock.calls[0]![0])).toBe('http://localhost:3000/api/v1/labels');
  });

  it('posts the bulk body to /api/v1/agent-labels/bulk', async () => {
    mockFetch.mockResolvedValueOnce({ ok: true, text: () => Promise.resolve('{"updated":2}') });
    const body = { agents: ['a', 'b'], set: { team: 'data' } };
    await expect(bulkUpdateLabels(body)).resolves.toEqual({ updated: 2 });
    const [url, init] = mockFetch.mock.calls[0]!;
    expect(url).toBe('/api/v1/agent-labels/bulk');
    expect(init).toMatchObject({ method: 'POST', body: JSON.stringify(body) });
  });

  describe('getLabelValue', () => {
    it('reads one pair, with both parts percent-encoded in the path', async () => {
      const payload = { name: 'odd', value: 'a,b c/d 100% é', key_count: 0, keys: [] };
      mockFetch.mockResolvedValueOnce({ ok: true, json: () => Promise.resolve(payload) });
      await expect(getLabelValue('odd', 'a,b c/d 100% é')).resolves.toEqual(payload);
      expect(String(mockFetch.mock.calls[0]![0])).toBe(
        'http://localhost:3000/api/v1/labels/odd/a%2Cb%20c%2Fd%20100%25%20%C3%A9',
      );
      expect(mockFetch.mock.calls[0]![1]).toMatchObject({ credentials: 'include' });
    });

    it('answers null when nothing uses the pair yet (404)', async () => {
      mockFetch.mockResolvedValueOnce({
        ok: false,
        status: 404,
        statusText: 'Not Found',
        text: () =>
          Promise.resolve(
            '{"message":"No request or key uses project: x yet.","error":"Not Found","statusCode":404}',
          ),
      });
      await expect(getLabelValue('project', 'x')).resolves.toBeNull();
    });

    it('rejects on any other failure', async () => {
      mockFetch.mockResolvedValueOnce({
        ok: false,
        status: 400,
        statusText: 'Bad Request',
        text: () => Promise.resolve('{"message":"bad","statusCode":400}'),
      });
      await expect(getLabelValue('Project', 'x')).rejects.toThrow('"statusCode":400');
    });
  });
});
