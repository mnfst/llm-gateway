import { createMaskVault, placeholderFor, type MaskVault } from 'manifest-shared';
import { restoreJson } from '../workflow-response';

describe('restoreJson', () => {
  let vault: MaskVault;

  beforeEach(() => {
    vault = createMaskVault();
    placeholderFor(vault, 'EMAIL', 'jane@acme.com');
    placeholderFor(vault, 'PERSON', 'Ana "Boss"\nSouza');
  });

  it('restores strings at any depth, in place, and counts each placeholder', () => {
    const answer = {
      id: 'x',
      created: 12,
      nothing: null,
      choices: [{ message: { content: 'Hi [EMAIL_1], [EMAIL_1] and [PERSON_1]' } }],
    };
    expect(restoreJson(answer, vault)).toBe(3);
    expect(answer).toEqual({
      id: 'x',
      created: 12,
      nothing: null,
      choices: [{ message: { content: 'Hi jane@acme.com, jane@acme.com and Ana "Boss"\nSouza' } }],
    });
  });

  it('escapes the value inside JSON text arguments, so they still parse', () => {
    const call = { function: { name: 'send', arguments: '{"to":"[PERSON_1]"}' } };
    expect(restoreJson(call, vault)).toBe(1);
    expect(JSON.parse(call.function.arguments)).toEqual({ to: 'Ana "Boss"\nSouza' });
  });

  it('restores strings held directly by an array', () => {
    const list = ['[EMAIL_1]', ['[EMAIL_1]']];
    expect(restoreJson(list, vault)).toBe(2);
    expect(list).toEqual(['jane@acme.com', ['jane@acme.com']]);
  });

  it('leaves unknown placeholders and redaction labels as they are', () => {
    const answer = { text: '[EMAIL_7] [EMAIL] [PHONE_1]' };
    expect(restoreJson(answer, vault)).toBe(0);
    expect(answer.text).toBe('[EMAIL_7] [EMAIL] [PHONE_1]');
  });

  it.each([[null], [undefined], [3], ['[EMAIL_1]']])(
    'accepts a value that is no object: %j',
    (value) => {
      expect(() => restoreJson(value, vault)).not.toThrow();
    },
  );

  it('does nothing with an empty vault', () => {
    const answer = { text: '[EMAIL_1]' };
    expect(restoreJson(answer, createMaskVault())).toBe(0);
    expect(answer.text).toBe('[EMAIL_1]');
  });

  it.each([
    [{ type: 'thinking', thinking: 'for [EMAIL_1]', signature: 's' }],
    [{ type: 'redacted_thinking', data: '[EMAIL_1]' }],
    [{ type: 'reasoning', encrypted_content: 'zz', summary: [{ text: '[EMAIL_1]' }] }],
  ])('leaves signed or encrypted reasoning alone: %j', (block) => {
    const answer = { content: [structuredClone(block), { type: 'text', text: '[EMAIL_1]' }] };
    expect(restoreJson(answer, vault)).toBe(1);
    expect(answer.content).toEqual([block, { type: 'text', text: 'jane@acme.com' }]);
  });

  it('restores a reasoning summary that is not encrypted', () => {
    const item = { type: 'reasoning', encrypted_content: null, summary: [{ text: '[EMAIL_1]' }] };
    expect(restoreJson(item, vault)).toBe(1);
    expect(item.summary[0].text).toBe('jane@acme.com');
  });

  it('writes plain values in a tool_use input, whatever its fields are named', () => {
    const input = {
      arguments: '[PERSON_1]',
      deep: { type: 'thinking', partial_json: ['[PERSON_1]'] },
    };
    const block = { type: 'tool_use', input };
    expect(restoreJson(block, vault)).toBe(2);
    expect(block.input).toEqual({
      arguments: 'Ana "Boss"\nSouza',
      deep: { type: 'thinking', partial_json: ['Ana "Boss"\nSouza'] },
    });
  });
});
