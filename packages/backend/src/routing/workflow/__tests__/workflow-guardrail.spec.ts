import {
  createGuardNode,
  createMaskVault,
  restoreText,
  type GuardrailCheckResult,
  type GuardrailEntity,
  type MaskVault,
  type WorkflowGuardNode,
  type WorkflowGuardrailRef,
} from 'manifest-shared';
import { WorkflowRequestTexts } from '../workflow-body-text';
import {
  GUARDRAIL_UNREACHABLE_MESSAGE,
  answerContext,
  runConnectedGuard,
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
const found = (...entities: GuardrailEntity[]): GuardrailCheckResult => ({
  flagged: entities.length > 0,
  categories: entities.map((entity) => entity.type),
  entities,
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
    input = { metadata: {}, headers: {}, texts };
  };
  const contents = () => input.texts.read().map((entry) => entry.text);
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
        phase: 'request',
      });
      expect(input.texts.changed()).toBe(false);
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

    it('never copies a raw error message to the trace', async () => {
      check.mockRejectedValue(new Error('Bad text: Jane Doe'));
      expect((await run(guard())).detail.failed).toBe('error');
    });
  });

  describe('a guardrail that returns the values it found', () => {
    const jane = { type: 'PERSON', value: 'Jane Doe' };
    const email = { type: 'EMAIL_ADDRESS', value: 'jane@acme.com' };

    it('masks every occurrence with one placeholder per value', async () => {
      check.mockResolvedValue(found(jane, email));
      const outcome = await run(guard());
      expect(contents()).toEqual(['I am [PERSON_1]', '[PERSON_1] again, [EMAIL_1]']);
      expect(vault.byPlaceholder.get('[PERSON_1]')).toBe('Jane Doe');
      expect(outcome).toMatchObject({
        output: 'next',
        detail: { flagged: true, found: 3, types: 'PERSON 2, EMAIL 1' },
      });
      expect(JSON.stringify(outcome)).not.toContain('Jane');
    });

    it('removes them for good when set to redact', async () => {
      check.mockResolvedValue(found(jane, email));
      await run(guard({ action: 'redact' }));
      expect(contents()).toEqual(['I am [PERSON]', '[PERSON] again, [EMAIL]']);
      expect(vault.byPlaceholder.size).toBe(0);
    });

    it('stops the request, unchanged, when set to block', async () => {
      check.mockResolvedValue(found(jane));
      expect(await run(guard({ action: 'block' }))).toMatchObject({
        output: null,
        blocked: 'Refused.',
        detail: { found: 2, blocked: true },
      });
      expect(input.texts.changed()).toBe(false);
    });

    it.each(['mask', 'block'] as const)(
      'ignores dates, links and one-character values when set to %s',
      async (action) => {
        ask('See https://acme.com on Monday, J');
        check.mockResolvedValue(
          found(
            { type: 'DATE_TIME', value: 'Monday' },
            { type: 'URL', value: 'https://acme.com' },
            { type: 'PERSON', value: ' J ' },
          ),
        );
        expect(await run(guard({ action }))).toMatchObject({
          output: 'next',
          detail: { flagged: false, found: 0, types: '' },
        });
        expect(input.texts.changed()).toBe(false);
      },
    );

    it('masks the longest of two overlapping values, once', async () => {
      ask('I am Jane Doe');
      check.mockResolvedValue(found({ type: 'PERSON', value: 'Jane' }, jane, { ...jane }));
      const outcome = await run(guard());
      expect(contents()).toEqual(['I am [PERSON_1]']);
      expect(outcome.detail.found).toBe(1);
    });

    it.each([
      ['PHONE_NUMBER', 'PHONE'],
      ['CREDIT_CARD', 'CARD'],
      ['IBAN_CODE', 'IBAN'],
      ['US_SSN', 'SSN'],
      ['IP_ADDRESS', 'IP'],
      ['LOCATION', 'LOCATION'],
      ['ORGANIZATION', 'ORG'],
      ['US_PASSPORT', 'ID'],
      ['UK_NHS', 'ID'],
      ['CRYPTO', 'DATA'],
    ])('writes a %s as a %s placeholder', async (type, tag) => {
      ask('it is xx99');
      check.mockResolvedValue(found({ type, value: 'xx99' }));
      await run(guard());
      expect(contents()).toEqual([`it is [${tag}_1]`]);
    });

    it.each(['[EMAIL_1]', 'EMAIL_1'])(
      'leaves the placeholder of an earlier step alone when it is reported as %s',
      async (value) => {
        ask('write to [EMAIL_1]');
        check.mockResolvedValue(found({ type: 'ORGANIZATION', value }));
        expect((await run(guard())).detail.found).toBe(0);
        expect(contents()).toEqual(['write to [EMAIL_1]']);
      },
    );

    it('masks what surrounds a placeholder, so that both can be restored', async () => {
      ask('from Jane Doe [EMAIL_1]');
      vault.byPlaceholder.set('[EMAIL_1]', 'jane@acme.com');
      check.mockResolvedValue(found({ type: 'PERSON', value: 'Jane Doe [EMAIL_1]' }));
      await run(guard());
      expect(contents()).toEqual(['from [PERSON_1] [EMAIL_1]']);
      expect(restoreText(contents()[0], vault).text).toBe('from Jane Doe jane@acme.com');
    });

    it('goes on when the request holds no text', async () => {
      ask('');
      check.mockResolvedValue(found());
      expect(await run(guard())).toMatchObject({ output: 'next', detail: { found: 0 } });
      expect(check.mock.calls[0][1].texts).toEqual([]);
    });
  });

  it('gives the last user message as the context of the answer', () => {
    ask('first', 'second');
    expect(answerContext(input)).toBe('second');
  });
});
