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
import {
  GUARDRAIL_UNREACHABLE_MESSAGE,
  runConnectedGuard,
  type ConnectedGuardNode,
} from '../workflow-guardrail';
import { WorkflowRequestTexts } from '../workflow-request-texts';
import type { WorkflowInput } from '../workflow-steps';

const guard = (
  over: Partial<WorkflowGuardNode> = {},
  refOver: Partial<WorkflowGuardrailRef> = {},
): ConnectedGuardNode => ({
  ...createGuardNode('g'),
  message: 'Refused.',
  ...over,
  guardrail: { id: 'conn-1', provider: 'presidio', timeoutMs: 1000, onError: 'block', ...refOver },
});
const found = (...entities: GuardrailEntity[]): GuardrailCheckResult => ({
  flagged: entities.length > 0,
  categories: entities.map((entity) => entity.type),
  entities,
});

describe('runConnectedGuard with a guardrail that returns the values it found', () => {
  let vault: MaskVault;
  let check: jest.Mock;
  let input: WorkflowInput;

  const ask = (...contents: string[]) => {
    const messages = contents.map((content) => ({ role: 'user', content }));
    const texts = new WorkflowRequestTexts({ messages }, undefined, 'chat_completions');
    input = { metadata: {}, headers: {}, tags: {}, texts };
  };
  const contents = () => input.texts.read().map((entry) => entry.text);
  const run = (node: ConnectedGuardNode) => runConnectedGuard(node, input, vault, check);

  beforeEach(() => {
    vault = createMaskVault();
    check = jest.fn();
    ask('I am Jane Doe', 'Jane Doe again, jane@acme.com');
  });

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

  // Good test: a value the guardrail names but that is nowhere in the texts cannot be hidden;
  // going on would send it to the model while the trace says it was found.
  it.each(['block', 'continue'] as const)(
    'stops a request whose values it cannot locate, even when set to %s',
    async (onError) => {
      check.mockResolvedValue(found({ type: 'PERSON', value: 'Janet Doe' }));
      expect(await run(guard({}, { onError }))).toEqual({
        output: null,
        blocked: GUARDRAIL_UNREACHABLE_MESSAGE,
        detail: {
          action: 'mask',
          guardrail: 'presidio',
          flagged: true,
          categories: 'PERSON',
          failed: 'unlocated',
          blocked: true,
        },
      });
      expect(input.texts.changed()).toBe(false);
    },
  );

  it('masks in the whole conversation what it found in the part it read', async () => {
    const messages = [
      { role: 'user', content: 'I am Jane Doe' },
      { role: 'assistant', content: 'Hello' },
      { role: 'user', content: 'Jane Doe again' },
    ];
    const texts = new WorkflowRequestTexts({ messages }, undefined, 'chat_completions');
    input = { metadata: {}, headers: {}, tags: {}, texts };
    check.mockResolvedValue(found({ type: 'PERSON', value: 'Jane Doe' }));
    const outcome = await run(guard({ reads: 'latest' }));
    expect(check.mock.calls[0][1].texts).toEqual(['Jane Doe again']);
    expect(outcome.detail).toMatchObject({ found: 1, types: 'PERSON 1' });
    expect(contents()).toEqual(['I am [PERSON_1]', 'Hello', '[PERSON_1] again']);
  });
});
