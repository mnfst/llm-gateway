import { createGuardNode, type ModelRoute, type WorkflowAiEntityKind } from 'manifest-shared';
import { WORKFLOW_MESSAGE_MAX_CHARS } from '../../workflow/workflow-request';
import type { GuardWithAi, StepUsage } from '../../workflow/workflow-steps';
import { sumUsage, WorkflowDetector } from '../workflow-detector';
import type { WorkflowModelCaller } from '../workflow-model-caller';

const SEPARATOR = '\n\n---\n\n';
const route: ModelRoute = { provider: 'ollama', authType: 'local', model: 'qwen3' };
const context = { agentId: 'agent-1', tenantId: 'tenant-1' };
const usage: StepUsage = { calls: 1, inputTokens: 40, outputTokens: 8, costUsd: 0.25 };

const nodeOf = (
  kinds: WorkflowAiEntityKind[] = ['person', 'organization'],
  model = route,
): GuardWithAi => ({
  ...createGuardNode('guard'),
  ai: { route: model, kinds, timeoutMs: 1000, onError: 'block' },
});
/** A detection answer that lists the given values. */
const found = (...values: [WorkflowAiEntityKind, string][]) => ({
  json: {
    choices: [
      {
        message: {
          content: JSON.stringify({ values: values.map(([kind, text]) => ({ kind, text })) }),
        },
      },
    ],
  },
  usage,
});
/** The document a call sent to the model. */
const documentOf = (request: { messages: { content: string }[] }): string =>
  request.messages[1].content.replace(/^<document>\n/, '').replace(/\n<\/document>$/, '');

describe('sumUsage', () => {
  it('adds up the calls, the tokens and the cost of the steps that called a model', () => {
    const other = { calls: 2, inputTokens: 5, outputTokens: 1, costUsd: 0.5 };
    expect(sumUsage([usage, undefined, other])).toEqual({
      calls: 3,
      inputTokens: 45,
      outputTokens: 9,
      costUsd: 0.75,
    });
  });

  it('answers zero for no call at all', () => {
    expect(sumUsage([])).toEqual({ calls: 0, inputTokens: 0, outputTokens: 0, costUsd: 0 });
  });

  it('keeps the cost unknown once the price of one call is unknown', () => {
    const unpriced = { ...usage, costUsd: null };
    expect(sumUsage([usage, unpriced, usage])).toEqual({
      calls: 3,
      inputTokens: 120,
      outputTokens: 24,
      costUsd: null,
    });
  });
});

describe('WorkflowDetector', () => {
  const call = jest.fn();
  const modelId = jest.fn();
  let detector: WorkflowDetector;

  beforeEach(() => {
    jest.resetAllMocks();
    modelId.mockReturnValue('qwen3:wire');
    call.mockResolvedValue(found());
    detector = new WorkflowDetector({ call, modelId } as unknown as WorkflowModelCaller);
  });

  it('asks the model of the step for the kinds it names, and answers what is written', async () => {
    call.mockResolvedValue(found(['person', 'jane doe'], ['organization', 'Acme']));
    const detection = await detector.detect(nodeOf(), ['Jane Doe works at Acme'], context);

    expect(detection).toEqual({
      values: [
        { tag: 'PERSON', value: 'Jane Doe' },
        { tag: 'ORG', value: 'Acme' },
      ],
      usage,
    });
    expect(call).toHaveBeenCalledTimes(1);
    const [calledRoute, request, calledContext] = call.mock.calls[0];
    expect(calledRoute).toBe(route);
    expect(calledContext).toBe(context);
    expect(modelId).toHaveBeenCalledWith(route);
    expect(request).toMatchObject({ model: 'qwen3:wire', stream: false, temperature: 0 });
    expect(request.messages[0].content).toContain('- "person": full or partial names of people');
    expect(request.messages[0].content).not.toContain('"address"');
    expect(documentOf(request)).toBe('Jane Doe works at Acme');
  });

  it('remembers what it found in a text: the same conversation costs no second call', async () => {
    call.mockResolvedValue(found(['person', 'Jane Doe']));
    await detector.detect(nodeOf(), ['Jane Doe wrote'], context);
    const again = await detector.detect(nodeOf(), ['Jane Doe wrote'], context);

    expect(again).toEqual({ values: [{ tag: 'PERSON', value: 'Jane Doe' }], usage: undefined });
    expect(call).toHaveBeenCalledTimes(1);
  });

  it('sends only the new messages of a conversation on its next turn', async () => {
    call.mockResolvedValueOnce(found(['person', 'Jane Doe']));
    await detector.detect(nodeOf(), ['Jane Doe wrote'], context);
    call.mockResolvedValueOnce(found(['organization', 'Acme']));
    const next = await detector.detect(nodeOf(), ['Jane Doe wrote', 'about Acme'], context);

    expect(documentOf(call.mock.calls[1][1])).toBe('about Acme');
    expect(next.values).toEqual([
      { tag: 'PERSON', value: 'Jane Doe' },
      { tag: 'ORG', value: 'Acme' },
    ]);
    expect(next.usage).toEqual(usage);
  });

  it('remembers for each text only the values written in it', async () => {
    call.mockResolvedValue(found(['person', 'Jane Doe'], ['organization', 'Acme']));
    await detector.detect(nodeOf(), ['Jane Doe wrote', 'about ACME'], context);

    expect(await detector.detect(nodeOf(), ['about ACME'], context)).toEqual({
      values: [{ tag: 'ORG', value: 'ACME' }],
      usage: undefined,
    });
    expect(call).toHaveBeenCalledTimes(1);
  });

  it('remembers that a text holds nothing', async () => {
    await detector.detect(nodeOf(), ['nothing here'], context);
    expect(await detector.detect(nodeOf(), ['nothing here'], context)).toEqual({
      values: [],
      usage: undefined,
    });
    expect(call).toHaveBeenCalledTimes(1);
  });

  it('reads several texts in one call, each once', async () => {
    await detector.detect(nodeOf(), ['first text', 'second text', 'first text'], context);
    expect(call).toHaveBeenCalledTimes(1);
    expect(documentOf(call.mock.calls[0][1])).toBe(`first text${SEPARATOR}second text`);
  });

  it.each([[['']], [['x']], [[' \n ', ' y ']], [[]]])(
    'calls no model for texts too short to hold a name: %j',
    async (texts) => {
      expect(await detector.detect(nodeOf(), texts, context)).toEqual({
        values: [],
        usage: undefined,
      });
      expect(call).not.toHaveBeenCalled();
    },
  );

  it.each([
    ['another model', nodeOf(['person', 'organization'], { ...route, model: 'gemma3' })],
    ['another provider', nodeOf(['person', 'organization'], { ...route, provider: 'lmstudio' })],
    ['other kinds of values', nodeOf(['person'])],
  ])('does not reuse what was found for a step with %s', async (_, other) => {
    call.mockResolvedValue(found(['organization', 'Acme']));
    await detector.detect(nodeOf(), ['about Acme'], context);
    const detection = await detector.detect(other, ['about Acme'], context);

    expect(call).toHaveBeenCalledTimes(2);
    // The answer is read against the kinds of the step that asks.
    expect(detection.values).toEqual(
      other.ai.kinds.includes('organization') ? [{ tag: 'ORG', value: 'Acme' }] : [],
    );
  });

  it('splits what one call cannot read into several, and adds up what they used', async () => {
    const first = `Jane Doe ${'a'.repeat(15_000)}`;
    const second = 'b'.repeat(15_000);
    call
      .mockResolvedValueOnce(found(['person', 'Jane Doe']))
      .mockResolvedValueOnce(found(['organization', 'Acme']));
    const detection = await detector.detect(nodeOf(), [first, second, 'about Acme'], context);

    expect(call).toHaveBeenCalledTimes(2);
    expect(documentOf(call.mock.calls[0][1])).toBe(first);
    expect(documentOf(call.mock.calls[1][1])).toBe(`${second}${SEPARATOR}about Acme`);
    expect(detection.values).toEqual([
      { tag: 'PERSON', value: 'Jane Doe' },
      { tag: 'ORG', value: 'Acme' },
    ]);
    expect(detection.usage).toEqual({ calls: 2, inputTokens: 80, outputTokens: 16, costUsd: 0.5 });
  });

  it('starts a new call for the text that would pass the limit of one document', async () => {
    const half = 'c'.repeat(WORKFLOW_MESSAGE_MAX_CHARS / 2);
    await detector.detect(nodeOf(), [half, half.replace('c', 'd'), 'tail text'], context);
    expect(call.mock.calls.map(([, request]) => documentOf(request).length)).toEqual([
      WORKFLOW_MESSAGE_MAX_CHARS + SEPARATOR.length,
      'tail text'.length,
    ]);
  });

  it('hands the model the beginning of a text longer than one document', async () => {
    const long = `Jane Doe ${'e'.repeat(WORKFLOW_MESSAGE_MAX_CHARS)}`;
    call.mockResolvedValue(found(['person', 'Jane Doe']));
    const detection = await detector.detect(nodeOf(), [long], context);

    expect(documentOf(call.mock.calls[0][1])).toBe(long.slice(0, WORKFLOW_MESSAGE_MAX_CHARS));
    expect(detection.values).toEqual([{ tag: 'PERSON', value: 'Jane Doe' }]);
  });

  it('remembers a long text by the part the model read', async () => {
    const long = `Jane Doe ${'e'.repeat(WORKFLOW_MESSAGE_MAX_CHARS)}`;
    call.mockResolvedValue(found(['person', 'Jane Doe']));
    await detector.detect(nodeOf(), [long], context);
    const again = await detector.detect(nodeOf(), [long], context);

    expect(call).toHaveBeenCalledTimes(1);
    expect(again.values).toEqual([{ tag: 'PERSON', value: 'Jane Doe' }]);
  });

  it.each([
    ['the model call fails', () => call.mockRejectedValue(new Error('http_503'))],
    [
      'the answer is not the JSON asked for',
      () =>
        call.mockResolvedValue({ json: { choices: [{ message: { content: 'none' } }] }, usage }),
    ],
  ])('fails, and remembers nothing, when %s', async (_, arrange) => {
    arrange();
    await expect(detector.detect(nodeOf(), ['Jane Doe wrote'], context)).rejects.toThrow(
      /^(http_503|unreadable)$/,
    );

    call.mockResolvedValue(found(['person', 'Jane Doe']));
    const retry = await detector.detect(nodeOf(), ['Jane Doe wrote'], context);
    expect(retry.values).toEqual([{ tag: 'PERSON', value: 'Jane Doe' }]);
    expect(call).toHaveBeenCalledTimes(2);
  });

  it('keeps what each detector found to itself', async () => {
    call.mockResolvedValue(found(['person', 'Jane Doe']));
    await detector.detect(nodeOf(), ['Jane Doe wrote'], context);
    const other = new WorkflowDetector({ call, modelId } as unknown as WorkflowModelCaller);
    await other.detect(nodeOf(), ['Jane Doe wrote'], context);
    expect(call).toHaveBeenCalledTimes(2);
  });
});
