import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createDefaultWorkflow } from 'manifest-shared';

const mockFetchJson = vi.fn();
const mockFetchMutate = vi.fn();
vi.mock('../../../src/services/api/core.js', () => ({
  fetchJson: (...args: unknown[]) => mockFetchJson(...args),
  fetchMutate: (...args: unknown[]) => mockFetchMutate(...args),
  routingPath: (agentName: string, suffix: string) =>
    `/routing/${encodeURIComponent(agentName)}/${suffix}`,
}));

import {
  getWorkflow,
  getWorkflowRunOfRequest,
  getWorkflowRuns,
  saveWorkflow,
  testWorkflow,
} from '../../../src/services/api/workflow';

const JSON_HEADERS = { 'Content-Type': 'application/json' };
const definition = createDefaultWorkflow();

describe('workflow API', () => {
  beforeEach(() => vi.clearAllMocks());

  it('reads the workflow of a key, never from the cache', async () => {
    mockFetchJson.mockResolvedValue({ enabled: false });
    await expect(getWorkflow('my key')).resolves.toEqual({ enabled: false });
    expect(mockFetchJson).toHaveBeenCalledWith('/routing/my%20key/workflow', undefined, {
      cache: false,
    });
  });

  it.each([['2026-01-02T03:04:05.006Z'], [null]])(
    'saves the workflow with the updated_at it was loaded with (%s)',
    async (loadedAt) => {
      mockFetchMutate.mockResolvedValue({ enabled: true });
      await expect(saveWorkflow('demo', definition, true, loadedAt)).resolves.toEqual({
        enabled: true,
      });
      expect(mockFetchMutate).toHaveBeenCalledWith('/routing/demo/workflow', {
        method: 'PUT',
        headers: JSON_HEADERS,
        body: JSON.stringify({ definition, enabled: true, updated_at: loadedAt }),
      });
    },
  );

  it('tests a draft on a message', async () => {
    const input = { definition, message: 'hi' };
    mockFetchMutate.mockResolvedValue({ outcome: 'model' });
    await expect(testWorkflow('demo', input)).resolves.toEqual({ outcome: 'model' });
    expect(mockFetchMutate).toHaveBeenCalledWith('/routing/demo/workflow/test', {
      method: 'POST',
      headers: JSON_HEADERS,
      body: JSON.stringify(input),
    });
  });

  it.each([
    [undefined, '20'],
    [5, '5'],
  ])('lists the last runs of a key (limit %s)', async (limit, sent) => {
    mockFetchJson.mockResolvedValue([]);
    await getWorkflowRuns('demo', limit);
    expect(mockFetchJson).toHaveBeenCalledWith(
      '/routing/demo/workflow/runs',
      { limit: sent },
      { cache: false },
    );
  });

  it('reads the run of one request', async () => {
    mockFetchJson.mockResolvedValue({ run: { id: 'run-1' } });
    await expect(getWorkflowRunOfRequest('req/1')).resolves.toEqual({ id: 'run-1' });
    expect(mockFetchJson).toHaveBeenCalledWith('/workflow-runs/by-request/req%2F1');
  });
});
