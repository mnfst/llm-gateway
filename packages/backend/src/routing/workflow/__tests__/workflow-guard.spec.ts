import {
  createGuardNode,
  createMaskVault,
  type MaskVault,
  type ModelRoute,
  type WorkflowGuardNode,
} from 'manifest-shared';
import { WorkflowRequestTexts } from '../workflow-body-text';
import { GUARD_UNCHECKED_MESSAGE, runGuard } from '../workflow-guard';
import type { WorkflowInput } from '../workflow-steps';

const route: ModelRoute = { provider: 'ollama', authType: 'local', model: 'finder' };
const usage = { calls: 1, inputTokens: 5, outputTokens: 3, costUsd: 0.01 };
const guard = (over: Partial<WorkflowGuardNode> = {}): WorkflowGuardNode => ({
  ...createGuardNode('g'),
  detectors: ['email'],
  ...over,
});
const ai = (over: Partial<NonNullable<WorkflowGuardNode['ai']>> = {}) => ({
  route,
  kinds: ['person' as const],
  timeoutMs: 1000,
  onError: 'block' as const,
  ...over,
});

describe('runGuard', () => {
  let vault: MaskVault;
  let detect: jest.Mock;
  let input: WorkflowInput;

  const ask = (...contents: string[]) => {
    const messages = contents.map((content) => ({ role: 'user', content }));
    const texts = new WorkflowRequestTexts({ messages }, undefined, 'chat_completions');
    input = { metadata: {}, headers: {}, texts };
  };
  const contents = () => input.texts.read().map((entry) => entry.text);

  beforeEach(() => {
    vault = createMaskVault();
    detect = jest.fn();
    ask('I am Jane, jane@acme.com', 'jane@acme.com or bob@acme.com');
  });

  it('masks every text with one placeholder per value and fills the vault', async () => {
    const outcome = await runGuard(guard(), input, vault, detect);
    expect(contents()).toEqual(['I am Jane, [EMAIL_1]', '[EMAIL_1] or [EMAIL_2]']);
    expect([...vault.byPlaceholder]).toEqual([
      ['[EMAIL_1]', 'jane@acme.com'],
      ['[EMAIL_2]', 'bob@acme.com'],
    ]);
    expect(outcome).toEqual({
      output: 'next',
      detail: { action: 'mask', found: 3, types: 'EMAIL 3' },
      usage: undefined,
    });
    expect(detect).not.toHaveBeenCalled();
  });

  it('redacts for good, leaving the vault empty', async () => {
    const node = guard({ action: 'redact', terms: ['jane'] });
    const outcome = await runGuard(node, input, vault, detect);
    expect(contents()[0]).toBe('I am [NAME], [NAME]@acme.com');
    expect(vault.byPlaceholder.size).toBe(0);
    expect(outcome.detail).toMatchObject({ action: 'redact', found: 4 });
  });

  it('leaves the request alone when nothing is found', async () => {
    ask('hello');
    const outcome = await runGuard(guard(), input, vault, detect);
    expect(input.texts.changed()).toBe(false);
    expect(outcome).toMatchObject({ output: 'next', detail: { found: 0, types: '' } });
  });

  it('blocks with its message, without changing the request', async () => {
    const node = guard({ action: 'block', message: 'Not here.' });
    const outcome = await runGuard(node, input, vault, detect);
    expect(outcome).toMatchObject({
      output: null,
      blocked: 'Not here.',
      detail: { action: 'block', blocked: true, found: 3, types: 'EMAIL 3' },
    });
    expect(input.texts.changed()).toBe(false);
  });

  it('blocks with the default message when it has none', async () => {
    const outcome = await runGuard(guard({ action: 'block', message: '' }), input, vault, detect);
    expect(outcome.blocked).toContain('must not leave your organization');
  });

  it('lets a clean request through a blocking guardrail', async () => {
    ask('hello');
    const outcome = await runGuard(guard({ action: 'block' }), input, vault, detect);
    expect(outcome.output).toBe('next');
    expect(outcome.blocked).toBeUndefined();
  });

  it('never puts a found value in the trace', async () => {
    const outcome = await runGuard(guard({ terms: ['Jane'] }), input, vault, detect);
    expect(JSON.stringify(outcome.detail)).not.toMatch(/jane|acme/i);
  });

  describe('with a detection model', () => {
    it('masks what the model found next to the patterns, and reports its usage', async () => {
      detect.mockResolvedValue({ values: [{ tag: 'PERSON', value: 'Jane' }], usage });
      ask('I am Jane, bob@acme.com');
      const outcome = await runGuard(guard({ ai: ai() }), input, vault, detect);
      expect(detect).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'g', ai: expect.objectContaining({ route }) }),
        ['I am Jane, bob@acme.com'],
      );
      expect(contents()).toEqual(['I am [PERSON_1], [EMAIL_1]']);
      expect(outcome.usage).toBe(usage);
      expect(outcome.detail).toEqual({
        action: 'mask',
        detection: 'ok',
        detected: 1,
        tokens: 8,
        costUsd: 0.01,
        found: 2,
        types: 'PERSON 1, EMAIL 1',
      });
    });

    it('stops the request when the model fails and the step is set to block', async () => {
      detect.mockRejectedValue(new Error('http_500'));
      const outcome = await runGuard(guard({ ai: ai() }), input, vault, detect);
      expect(outcome).toEqual({
        output: null,
        blocked: GUARD_UNCHECKED_MESSAGE,
        detail: {
          action: 'mask',
          detection: 'failed',
          failed: 'http_500',
          found: 0,
          blocked: true,
        },
      });
      expect(input.texts.changed()).toBe(false);
    });

    it('still applies patterns and listed names when set to continue', async () => {
      detect.mockRejectedValue(new Error('Some private text'));
      const node = guard({ terms: ['Jane'], ai: ai({ onError: 'continue' }) });
      ask('Jane: bob@acme.com');
      const outcome = await runGuard(node, input, vault, detect);
      expect(contents()).toEqual(['[NAME_1]: [EMAIL_1]']);
      expect(outcome.detail).toMatchObject({ detection: 'failed', failed: 'error', found: 2 });
    });

    it('fails without calling anything when no model is chosen', async () => {
      const outcome = await runGuard(guard({ ai: ai({ route: null }) }), input, vault, detect);
      expect(outcome.detail).toMatchObject({ failed: 'no_model' });
      expect(detect).not.toHaveBeenCalled();
    });

    it('fails with "timeout" when the model is too slow', async () => {
      detect.mockReturnValue(new Promise(() => undefined));
      const outcome = await runGuard(guard({ ai: ai({ timeoutMs: 1 }) }), input, vault, detect);
      expect(outcome.detail).toMatchObject({ failed: 'timeout' });
    });

    it('does not call the model when no kind is asked for', async () => {
      await runGuard(guard({ ai: ai({ kinds: [] }) }), input, vault, detect);
      expect(detect).not.toHaveBeenCalled();
    });
  });
});
