import {
  createGuardNode,
  createMaskVault,
  createValueFinder,
  type GuardrailCheckResult,
  type MaskVault,
  type WorkflowGuardNode,
  type WorkflowGuardrailRef,
} from 'manifest-shared';
import { WorkflowRequestTexts } from '../workflow-request-texts';
import {
  GUARDRAIL_UNREACHABLE_MESSAGE,
  answerContext,
  runConnectedGuard,
  tally,
  type ConnectedGuardNode,
} from '../workflow-guardrail';
import type { WorkflowInput } from '../workflow-steps';

const ref = (over: Partial<WorkflowGuardrailRef> = {}): WorkflowGuardrailRef => ({
  id: 'conn-1',
  provider: 'presidio',
  timeoutMs: 1000,
  onError: 'block',
  ...over,
});
const guard = (
  over: Partial<WorkflowGuardNode> = {},
  refOver: Partial<WorkflowGuardrailRef> = {},
): ConnectedGuardNode => ({
  ...createGuardNode('g'),
  message: 'Refused.',
  ...over,
  guardrail: ref(refOver),
});
const verdict = (flagged: boolean, categories: string[] = []): GuardrailCheckResult => ({
  flagged,
  categories,
  entities: [],
});

describe('runConnectedGuard', () => {
  let vault: MaskVault;
  let check: jest.Mock;
  let input: WorkflowInput;

  const ask = (...contents: string[]) => {
    const messages = contents.map((content) => ({ role: 'user', content }));
    const texts = new WorkflowRequestTexts({ messages }, undefined, 'chat_completions');
    input = { metadata: {}, headers: {}, tags: {}, texts };
  };
  const run = (node: ConnectedGuardNode) => runConnectedGuard(node, input, vault, check);

  beforeEach(() => {
    vault = createMaskVault();
    check = jest.fn();
    ask('I am Jane Doe', 'Jane Doe again, jane@acme.com');
  });

  describe('a guardrail that gives a verdict', () => {
    it('lets a clean request through, unchanged', async () => {
      check.mockResolvedValue(verdict(false));
      const node = guard({}, { provider: 'llama_guard' });
      expect(await run(node)).toEqual({
        output: 'next',
        detail: { action: 'mask', guardrail: 'llama_guard', flagged: false, categories: '' },
      });
      expect(check).toHaveBeenCalledWith(node.guardrail, {
        texts: ['I am Jane Doe', 'Jane Doe again, jane@acme.com'],
        roles: ['user', 'user'],
        phase: 'request',
      });
      expect(input.texts.changed()).toBe(false);
    });

    it('says who wrote each text: the system prompt, the user, the model, a tool', async () => {
      check.mockResolvedValue(verdict(false));
      const messages = [
        { role: 'system', content: 'rules' },
        { role: 'user', content: 'hi' },
        { role: 'assistant', content: 'calling' },
        { role: 'tool', content: 'result' },
      ];
      const texts = new WorkflowRequestTexts({ messages }, undefined, 'chat_completions');
      input = { metadata: {}, headers: {}, tags: {}, texts };
      await run(guard({}, { provider: 'llama_guard' }));
      expect(check.mock.calls[0][1]).toEqual({
        texts: ['rules', 'hi', 'calling', 'result'],
        roles: ['system', 'user', 'assistant', 'tool'],
        phase: 'request',
      });
    });

    // Good test: a caller resends the earlier turns with every request; a step set to read
    // what is new must not pay for them again, nor skip what a tool answered since.
    it('reads only what is new since the user last wrote when the step says so', async () => {
      check.mockResolvedValue(verdict(false));
      const messages = [
        { role: 'system', content: 'rules' },
        { role: 'user', content: 'old' },
        { role: 'assistant', content: 'old answer' },
        { role: 'user', content: 'new' },
        { role: 'tool', content: 'result' },
      ];
      const texts = new WorkflowRequestTexts({ messages }, undefined, 'chat_completions');
      input = { metadata: {}, headers: {}, tags: {}, texts };
      await run(guard({ action: 'block', reads: 'latest' }, { provider: 'llama_guard' }));
      expect(check.mock.calls[0][1]).toEqual({
        texts: ['new', 'result'],
        roles: ['user', 'tool'],
        phase: 'request',
      });
    });

    it.each(['mask', 'redact', 'block'] as const)(
      'stops a flagged request with the step message, even when set to %s',
      async (action) => {
        check.mockResolvedValue(verdict(true, ['S1', 'S9']));
        expect(await run(guard({ action }, { provider: 'lakera_guard' }))).toEqual({
          output: null,
          blocked: 'Refused.',
          detail: {
            action,
            guardrail: 'lakera_guard',
            flagged: true,
            categories: 'S1, S9',
            blocked: true,
          },
        });
        expect(input.texts.changed()).toBe(false);
      },
    );

    it('falls back to the default message when the step has none', async () => {
      check.mockResolvedValue(verdict(true));
      const outcome = await run(guard({ message: '' }, { provider: 'llama_guard' }));
      expect(outcome.blocked).toContain('must not leave your organization');
    });

    it('keeps at most eight categories in the trace', async () => {
      const categories = Array.from({ length: 12 }, (_, i) => `C${i + 1}`);
      check.mockResolvedValue(verdict(true, categories));
      const { detail } = await run(guard({}, { provider: 'llama_guard' }));
      expect(detail.categories).toBe('C1, C2, C3, C4, C5, C6, C7, C8');
    });
  });

  describe('a guardrail that cannot answer', () => {
    it('stops the request when set to block', async () => {
      check.mockRejectedValue(new Error('http_503'));
      expect(await run(guard())).toEqual({
        output: null,
        blocked: GUARDRAIL_UNREACHABLE_MESSAGE,
        detail: { action: 'mask', guardrail: 'presidio', failed: 'http_503', blocked: true },
      });
    });

    it('lets the request through when set to continue', async () => {
      check.mockRejectedValue(new Error('network'));
      expect(await run(guard({}, { onError: 'continue' }))).toEqual({
        output: 'next',
        detail: { action: 'mask', guardrail: 'presidio', failed: 'network' },
      });
      expect(input.texts.changed()).toBe(false);
    });

    it.each([
      ['block', null],
      ['continue', 'next'],
    ] as const)('follows "%s" when it does not answer in time', async (onError, output) => {
      check.mockReturnValue(new Promise(() => undefined));
      const outcome = await run(guard({}, { onError, timeoutMs: 5 }));
      expect(outcome).toMatchObject({ output, detail: { failed: 'timeout' } });
    });

    // Good test: "continue" is for a service that is away, slow or busy. A failure the caller can
    // cause (a text too long, one the service refuses) must never be a way around the check.
    it.each(['timeout', 'network', 'circuit_open', 'http_408', 'http_429', 'http_500', 'http_503'])(
      'lets the request through on %s when set to continue',
      async (reason) => {
        check.mockRejectedValue(new Error(reason));
        const outcome = await run(guard({}, { onError: 'continue' }));
        expect(outcome).toEqual({
          output: 'next',
          detail: { action: 'mask', guardrail: 'presidio', failed: reason },
        });
      },
    );

    it.each([
      ['http_400', 'http_400'],
      ['http_401', 'http_401'],
      ['http_413', 'http_413'],
      ['too_long', 'too_long'],
      ['Bad text: Jane Doe', 'error'],
    ])('stops the request on %s, even when set to continue', async (reason, failed) => {
      check.mockRejectedValue(new Error(reason));
      expect(await run(guard({}, { onError: 'continue' }))).toEqual({
        output: null,
        blocked: GUARDRAIL_UNREACHABLE_MESSAGE,
        detail: { action: 'mask', guardrail: 'presidio', failed, blocked: true },
      });
      expect(input.texts.changed()).toBe(false);
    });

    it('never copies a raw error message to the trace', async () => {
      check.mockRejectedValue(new Error('Bad text: Jane Doe'));
      expect((await run(guard())).detail.failed).toBe('error');
    });
  });

  it('counts what a finder sees in every text, by tag, without keeping a value', () => {
    const find = createValueFinder([
      { tag: 'EMAIL', value: 'jane@acme.com' },
      { tag: 'PERSON', value: 'Jane Doe' },
    ]);
    const counted = tally(['jane@acme.com, Jane Doe', '', 'JANE@ACME.COM again'], find);
    expect(counted).toEqual({ found: 3, types: 'EMAIL 2, PERSON 1' });
    expect(tally(['nothing here'], find)).toEqual({ found: 0, types: '' });
    expect(tally([], find)).toEqual({ found: 0, types: '' });
  });

  it('gives the last user message as the context of the answer', () => {
    ask('first', 'second');
    expect(answerContext(input)).toBe('second');
  });
});
