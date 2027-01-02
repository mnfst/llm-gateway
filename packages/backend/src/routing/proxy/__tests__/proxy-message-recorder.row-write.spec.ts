import { ProxyMessageRecorder } from '../proxy-message-recorder';
import { insertRow, updateRows } from '../../../common/utils/row-write';

jest.mock('../../../common/utils/row-write');

const insertRowMock = jest.mocked(insertRow);
const updateRowsMock = jest.mocked(updateRows);

describe('ProxyMessageRecorder ledger writes', () => {
  const ctx = {
    tenantId: 'tenant-1',
    agentId: 'agent-1',
    agentName: 'agent',
    userId: 'user-1',
    tags: {},
  };
  const usage = { prompt_tokens: 10, completion_tokens: 5 };

  function setup() {
    const execute = jest.fn().mockResolvedValue(undefined);
    const requestQb: Record<string, jest.Mock> = { execute };
    for (const key of ['insert', 'into', 'values', 'orUpdate', 'orIgnore']) {
      requestQb[key] = jest.fn(() => requestQb);
    }
    const requestRepo = { createQueryBuilder: jest.fn(() => requestQb) };
    const messageRepo = {
      insert: jest.fn().mockResolvedValue(undefined),
      update: jest.fn().mockResolvedValue(undefined),
      manager: { getRepository: jest.fn(() => requestRepo) },
    };
    const recorder = new ProxyMessageRecorder(
      messageRepo as never,
      { getByModel: jest.fn() } as never,
      { emit: jest.fn() } as never,
      {
        canonicalizeAgentMessageKeys: jest.fn(
          async (_tenant: string, provider: string | null, model: string | null) => ({
            provider,
            model,
          }),
        ),
      } as never,
      {} as never,
    );
    return { recorder, messageRepo, requestRepo, execute };
  }

  function attemptRef(pending: boolean) {
    return {
      id: 'attempt-1',
      attemptNumber: 1,
      startedAtMs: 1_000,
      startedAt: '2027-01-01T10:00:00.000Z',
      completedAtMs: 1_040,
      pendingWrite: Promise.resolve(pending),
    };
  }

  beforeEach(() => {
    insertRowMock.mockReset().mockResolvedValue(true);
    updateRowsMock.mockReset().mockResolvedValue({ affected: 1 });
  });

  it('inserts the pending Request and ignores one that exists', async () => {
    const { recorder, requestRepo } = setup();

    await recorder.recordPendingRequest(ctx, {
      requestId: 'request-1',
      timestamp: '2027-01-01T10:00:00.000Z',
    });

    expect(insertRowMock).toHaveBeenCalledWith(
      requestRepo,
      expect.objectContaining({ id: 'request-1', status: 'pending' }),
      'ignore',
    );
    expect(requestRepo.createQueryBuilder).not.toHaveBeenCalled();
    recorder.onModuleDestroy();
  });

  it('inserts the pending Provider Attempt', async () => {
    const { recorder, messageRepo } = setup();

    await recorder.recordPendingProviderAttempt(ctx, 'request-1', attemptRef(false), {
      provider: 'openai',
      model: 'gpt-4o',
    });

    expect(insertRowMock).toHaveBeenCalledWith(
      messageRepo,
      expect.objectContaining({ id: 'attempt-1', request_id: 'request-1', status: 'pending' }),
    );
    expect(messageRepo.insert).not.toHaveBeenCalled();
    recorder.onModuleDestroy();
  });

  it('finishes the Request and updates its pending Provider Attempt', async () => {
    const { recorder, messageRepo, requestRepo } = setup();

    await recorder.recordSuccessMessage(ctx, 'gpt-4o', 'default', 'default', usage, {
      requestId: 'request-1',
      attempt: attemptRef(true),
      provider: 'openai',
    });

    expect(insertRowMock).toHaveBeenCalledWith(
      requestRepo,
      expect.objectContaining({ id: 'request-1', status: 'success' }),
      { target: ['id'], update: expect.arrayContaining(['status', 'duration_ms']) },
    );
    expect(updateRowsMock).toHaveBeenCalledWith(
      messageRepo,
      { id: 'attempt-1' },
      expect.objectContaining({ status: 'success', duration_ms: 40 }),
    );
    expect(updateRowsMock.mock.calls[0][2]).not.toHaveProperty('id');
    expect(messageRepo.update).not.toHaveBeenCalled();
    expect(messageRepo.insert).not.toHaveBeenCalled();
    recorder.onModuleDestroy();
  });

  it('writes with TypeORM what the statement writer declines', async () => {
    insertRowMock.mockResolvedValue(false);
    updateRowsMock.mockResolvedValue(null);
    const { recorder, messageRepo, execute } = setup();

    await recorder.recordPendingProviderAttempt(ctx, 'request-1', attemptRef(false), {
      provider: 'openai',
      model: 'gpt-4o',
    });
    await recorder.recordSuccessMessage(ctx, 'gpt-4o', 'default', 'default', usage, {
      requestId: 'request-1',
      attempt: attemptRef(true),
      provider: 'openai',
    });

    expect(execute).toHaveBeenCalledTimes(1);
    expect(messageRepo.insert).toHaveBeenCalledWith(expect.objectContaining({ id: 'attempt-1' }));
    expect(messageRepo.update).toHaveBeenCalledWith(
      { id: 'attempt-1' },
      expect.objectContaining({ status: 'success' }),
    );
    recorder.onModuleDestroy();
  });
});
