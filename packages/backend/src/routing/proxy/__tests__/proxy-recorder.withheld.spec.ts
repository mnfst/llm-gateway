import { ManifestRequest } from '../../../entities/request.entity';
import type { IngestEventBusService } from '../../../common/services/ingest-event-bus.service';
import type { ModelPricingCacheService } from '../../../model-prices/model-pricing-cache.service';
import type { IngestionContext } from '../../../otlp/interfaces/ingestion-context.interface';
import { FAILED_WITHOUT_MESSAGE, ProxyMessageRecorder } from '../proxy-message-recorder';
import { recordSuccess } from '../proxy-response-handler';
import type { RoutingMeta } from '../proxy.service';

const ctx: IngestionContext = {
  tenantId: 'tenant-1',
  agentId: 'agent-1',
  agentName: 'test-agent',
  userId: 'user-1',
  tags: {},
};
const settle = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

describe('ProxyMessageRecorder.recordAnswerWithheld', () => {
  const update = jest.fn();
  const getRepository = jest.fn();
  const emit = jest.fn();
  let recorder: ProxyMessageRecorder;

  beforeEach(() => {
    jest.resetAllMocks();
    getRepository.mockReturnValue({ update });
    recorder = new ProxyMessageRecorder(
      { manager: { getRepository } } as never,
      {} as unknown as ModelPricingCacheService,
      { emit } as unknown as IngestEventBusService,
      {} as never,
      {} as never,
    );
  });
  afterEach(() => recorder.onModuleDestroy());

  // Good test: the provider did its work, so its attempt stays a success; the request says what
  // the caller got, which is the message of the step and not the answer of the model.
  it('fails the request of the tenant with what the caller got, as a refusal of a policy', async () => {
    await recorder.recordAnswerWithheld(ctx, 'req-1', {
      errorCode: 'M205',
      errorMessage: 'Withheld.',
    });
    expect(getRepository).toHaveBeenCalledWith(ManifestRequest);
    expect(update).toHaveBeenCalledTimes(1);
    expect(update).toHaveBeenCalledWith(
      { id: 'req-1', tenant_id: 'tenant-1' },
      {
        status: 'failed',
        error_message: 'Withheld.',
        error_code: 'M205',
        error_http_status: null,
        error_origin: 'policy',
        error_class: 'guardrail_blocked',
      },
    );
    expect(emit).toHaveBeenCalledWith('tenant-1', 'message', 'user-1');
  });

  it('records an answer too long to check as a workflow that failed', async () => {
    await recorder.recordAnswerWithheld(ctx, 'req-1', {
      errorCode: 'M206',
      errorMessage: 'This answer is too long to be checked, so it was stopped.',
    });
    expect(update.mock.calls[0][1]).toMatchObject({
      error_code: 'M206',
      error_origin: 'config',
      error_class: 'workflow_failed',
    });
  });

  it('keeps no secret of a message, cuts a long one, and never leaves it empty', async () => {
    const long = `key sk-proj-${'a'.repeat(40)} ${'x'.repeat(3000)}`;
    await recorder.recordAnswerWithheld(ctx, 'req-1', { errorCode: 'M205', errorMessage: long });
    await recorder.recordAnswerWithheld(ctx, 'req-2', { errorCode: 'M205', errorMessage: '' });
    const [first, second] = update.mock.calls.map((call) => call[1].error_message as string);
    expect(first).toHaveLength(2000);
    expect(first).not.toContain('sk-proj-aaaa');
    expect(second).toBe(FAILED_WITHOUT_MESSAGE);
  });
});

describe('recordSuccess with an answer a step withheld', () => {
  const meta = (over: Partial<RoutingMeta> = {}): RoutingMeta => ({
    tier: 'standard' as RoutingMeta['tier'],
    model: 'gpt-4o',
    provider: 'openai',
    confidence: 0.9,
    reason: 'auto',
    ...over,
  });
  const withheld = { errorCode: 'M205' as const, errorMessage: 'Withheld.' };
  const order: string[] = [];
  const written = (name: string) => async () => {
    await settle();
    order.push(name);
  };
  const recorder = {
    recordSuccessMessage: jest.fn(),
    recordFallbackSuccess: jest.fn(),
    recordAnswerWithheld: jest.fn(),
  };
  const record = (routing: RoutingMeta, fallbackTs: string | undefined, held?: typeof withheld) =>
    recordSuccess(
      ctx,
      routing,
      null,
      fallbackTs,
      recorder as never,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      'req-1',
      1,
      'chat_completions',
      undefined,
      held,
    );

  beforeEach(() => {
    jest.resetAllMocks();
    order.length = 0;
    recorder.recordSuccessMessage.mockImplementation(written('attempt'));
    recorder.recordFallbackSuccess.mockImplementation(written('fallback attempt'));
    recorder.recordAnswerWithheld.mockImplementation(written('request failed'));
  });

  // Good test: the request row must exist before it is failed, or the update finds nothing.
  it('fails the request once the attempt of the model is written', async () => {
    record(meta(), undefined, withheld);
    await settle();
    await settle();
    await settle();
    expect(order).toEqual(['attempt', 'request failed']);
    expect(recorder.recordAnswerWithheld).toHaveBeenCalledWith(ctx, 'req-1', withheld);
  });

  it('does the same after a fallback answered', async () => {
    record(meta({ fallbackFromModel: 'gpt-4o-mini' }), '2026-01-01T00:00:00Z', withheld);
    await settle();
    await settle();
    await settle();
    expect(order).toEqual(['fallback attempt', 'request failed']);
  });

  // Good test: a failed attempt write must not leave a withheld answer recorded as a success.
  it('still fails the request when the attempt could not be written', async () => {
    recorder.recordSuccessMessage.mockRejectedValue(new Error('db down'));
    record(meta(), undefined, withheld);
    await settle();
    await settle();
    await settle();
    expect(order).toEqual(['request failed']);
    expect(recorder.recordAnswerWithheld).toHaveBeenCalledWith(ctx, 'req-1', withheld);
  });

  it('fails nothing when the answer went out', async () => {
    record(meta(), undefined);
    await settle();
    await settle();
    expect(order).toEqual(['attempt']);
    expect(recorder.recordAnswerWithheld).not.toHaveBeenCalled();
  });
});
