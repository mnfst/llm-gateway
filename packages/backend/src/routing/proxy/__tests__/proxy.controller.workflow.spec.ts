import type { IngestEventBusService } from '../../../common/services/ingest-event-bus.service';
import { settlePendingWork } from '../../../common/utils/pending-work';
import { ProxyController } from '../proxy.controller';
import { ProxyMessageRecorder } from '../proxy-message-recorder';
import type { ProxyRequestOptions } from '../proxy-types';
import { ReasoningContentCache } from '../reasoning-content-cache';
import { ThinkingBlockCache } from '../thinking-block-cache';
import { ThoughtSignatureCache } from '../thought-signature-cache';
import type { WorkflowRuntimeService } from '../workflow-runtime.service';
import { executionOf, guard, restore } from './workflow-response-hook.helpers';

/** The answer of the provider, which repeats the placeholder the request carried. */
const providerAnswer = () => ({
  id: 'x',
  choices: [{ index: 0, message: { role: 'assistant', content: 'Sent to [EMAIL_1].' } }],
});
const answered = (content: string) => ({
  id: 'x',
  choices: [{ index: 0, message: { role: 'assistant', content } }],
});

/** An Express response that keeps the listeners of its `close` event. */
function mockResponse() {
  const closeListeners: (() => void)[] = [];
  const res = {
    statusCode: 200,
    headersSent: false,
    destroyed: false,
    writableEnded: false,
    setHeader: jest.fn(),
    getHeader: jest.fn(),
    removeHeader: jest.fn(),
    flushHeaders: jest.fn(),
    write: jest.fn(),
    end: jest.fn(),
    send: jest.fn(),
    json: jest.fn(),
    status: jest.fn(),
    once: jest.fn((event: string, listener: () => void) => {
      if (event === 'close') closeListeners.push(listener);
    }),
  };
  res.status.mockReturnValue(res);
  const json = res.json;
  return { res, json, close: () => closeListeners.forEach((listener) => listener()) };
}

const request = () => ({
  ingestionContext: {
    tenantId: 'tenant-1',
    userId: 'user-1',
    agentId: 'agent-1',
    agentName: 'test-agent',
  },
  body: { messages: [{ role: 'user', content: 'mail jane@acme.com' }] },
  headers: {},
  ip: '127.0.0.1',
});

describe('ProxyController with the workflow of a key', () => {
  const proxyRequest = jest.fn();
  const finish = jest.fn();
  const checkAnswer = jest.fn();
  const runtime = { finish, checkAnswer } as unknown as WorkflowRuntimeService;
  let recorder: ProxyMessageRecorder;

  const controllerWith = (workflowRuntime?: WorkflowRuntimeService): ProxyController => {
    const repo = {
      insert: jest.fn().mockResolvedValue({}),
      findOne: jest.fn().mockResolvedValue(null),
      find: jest.fn().mockResolvedValue([]),
      update: jest.fn().mockResolvedValue({}),
      manager: { transaction: jest.fn() },
    };
    const manager = { getRepository: () => repo, query: jest.fn().mockResolvedValue([]) };
    repo.manager.transaction.mockImplementation(async (run: (m: unknown) => unknown) =>
      run(manager),
    );
    const canonicalizeAgentMessageKeys = jest.fn(
      async (_agentId: string, provider: string | null, model: string | null) => ({
        provider,
        model,
      }),
    );
    recorder = new ProxyMessageRecorder(
      repo as never,
      { getByModel: jest.fn().mockReturnValue(undefined) } as never,
      { emit: jest.fn() } as unknown as IngestEventBusService,
      { canonicalizeAgentMessageKeys } as never,
      {
        getCostPerRequest: jest.fn().mockReturnValue(null),
        resolveCostPerRequest: jest.fn().mockResolvedValue(null),
      } as never,
    );
    return new ProxyController(
      { proxyRequest } as never,
      {
        checkLimit: jest.fn(),
        checkIpLimit: jest.fn(),
        recordSuccess: jest.fn(),
        acquireSlot: jest.fn(),
        releaseSlot: jest.fn(),
      } as never,
      {} as never,
      recorder,
      new ThoughtSignatureCache(),
      new ThinkingBlockCache(),
      new ReasoningContentCache(),
      { getModelsForAgent: jest.fn().mockResolvedValue([]) } as never,
      { assertWithinRequestLimit: jest.fn().mockResolvedValue(undefined) } as never,
      { report: jest.fn() } as never,
      { getCapabilities: jest.fn().mockResolvedValue(null) } as never,
      { lookupModelCapabilities: jest.fn().mockReturnValue(null) } as never,
      { liveRoutes: jest.fn().mockResolvedValue([]) } as never,
      { isRecording: jest.fn().mockResolvedValue(false) } as never,
      { available: true, save: jest.fn().mockResolvedValue(undefined) } as never,
      workflowRuntime,
    );
  };
  /** The proxy service as it behaves for a key with a masking workflow. */
  const serveThroughWorkflow = (execution = executionOf(restore)) => {
    proxyRequest.mockImplementation(async (opts: ProxyRequestOptions) => {
      opts.onWorkflow?.(execution);
      return {
        forward: {
          response: new Response(JSON.stringify(providerAnswer()), { status: 200 }),
          isGoogle: false,
          isAnthropic: false,
          isChatGpt: false,
        },
        meta: { tier: 'standard', model: 'gpt-4o', provider: 'OpenAI', confidence: 1, reason: 's' },
      };
    });
    return execution;
  };

  beforeEach(() => jest.resetAllMocks());
  afterEach(() => recorder.onModuleDestroy());

  it('hands the proxy the id of the request, so the run of the workflow is stored with it', async () => {
    serveThroughWorkflow();
    const { res } = mockResponse();
    await controllerWith(runtime).chatCompletions(request() as never, res as never);

    const opts = proxyRequest.mock.calls[0][0] as ProxyRequestOptions;
    expect(opts.requestId).toMatch(/^[0-9a-f-]{36}$/);
    expect(opts.onWorkflow).toEqual(expect.any(Function));
  });

  it('puts the masked values back in the answer the caller gets', async () => {
    serveThroughWorkflow();
    const { res, json } = mockResponse();
    await controllerWith(runtime).chatCompletions(request() as never, res as never);

    expect(json).toHaveBeenCalledTimes(1);
    expect(json).toHaveBeenCalledWith(answered('Sent to jane@acme.com.'));
  });

  it('closes the run of the workflow once the response is over, with what was restored', async () => {
    const execution = serveThroughWorkflow();
    const { res, close } = mockResponse();
    await controllerWith(runtime).chatCompletions(request() as never, res as never);
    expect(finish).not.toHaveBeenCalled();

    close();
    expect(finish).toHaveBeenCalledTimes(1);
    expect(finish).toHaveBeenCalledWith(execution, 1);
  });

  // Good test: the model answered, but the caller got the message of a step instead. The
  // Requests log must say so, or a withheld answer would read as a success.
  it('records as failed a request whose answer a step placed after the model stopped', async () => {
    serveThroughWorkflow(executionOf(guard));
    checkAnswer.mockImplementation(async (held: ReturnType<typeof executionOf>) => {
      Object.assign(held.walk.result, {
        outcome: 'blocked',
        blocked: { nodeId: 'guard', message: 'Withheld.' },
      });
      return 'Withheld.';
    });
    const { res, json } = mockResponse();
    const controller = controllerWith(runtime);
    const failed = jest.spyOn(recorder, 'recordAnswerWithheld').mockResolvedValue(undefined);
    await controller.chatCompletions(request() as never, res as never);
    await settlePendingWork(1000);

    expect(json).toHaveBeenCalledTimes(1);
    expect(json.mock.calls[0][0].choices[0].message.content).toBe('Withheld.');
    const { requestId } = proxyRequest.mock.calls[0][0] as ProxyRequestOptions;
    expect(failed).toHaveBeenCalledTimes(1);
    expect(failed).toHaveBeenCalledWith(
      expect.objectContaining({ tenantId: 'tenant-1', agentId: 'agent-1' }),
      requestId,
      { errorCode: 'M205', errorMessage: 'Withheld.' },
    );
  });

  it('fails no request whose answer the steps let out', async () => {
    serveThroughWorkflow(executionOf(guard));
    checkAnswer.mockResolvedValue(null);
    const { res, json } = mockResponse();
    const controller = controllerWith(runtime);
    const failed = jest.spyOn(recorder, 'recordAnswerWithheld').mockResolvedValue(undefined);
    await controller.chatCompletions(request() as never, res as never);
    await settlePendingWork(1000);

    expect(json).toHaveBeenCalledWith(providerAnswer());
    expect(failed).not.toHaveBeenCalled();
  });

  it('leaves the response alone when the gateway runs without the workflow runtime', async () => {
    serveThroughWorkflow();
    const { res, json, close } = mockResponse();
    await controllerWith(undefined).chatCompletions(request() as never, res as never);

    expect(json).toHaveBeenCalledWith(providerAnswer());
    close();
    expect(finish).not.toHaveBeenCalled();
  });
});
