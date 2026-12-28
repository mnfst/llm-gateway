import { MASK_NOTICE, addMaskNotice } from '../workflow-mask-notice';

type Json = Record<string, unknown>;

const user = { role: 'user', content: 'hi' };
const joined = `rules\n\n${MASK_NOTICE}`;

describe('addMaskNotice', () => {
  describe('chat_completions', () => {
    it.each(['system', 'developer'])('adds the note to a first %s message', (role) => {
      const first = { role, content: 'rules', name: 'n' };
      const body: Json = { messages: [first, user] };
      addMaskNotice(body, 'chat_completions');
      expect(body.messages).toEqual([{ role, content: joined, name: 'n' }, user]);
      expect(first.content).toBe('rules');
    });

    it('puts a system message first when the text cannot be added to one', () => {
      const parts = { role: 'system', content: [{ type: 'text', text: 'rules' }] };
      for (const messages of [[user], [parts, user]]) {
        const body: Json = { messages };
        addMaskNotice(body, 'chat_completions');
        expect(body.messages).toEqual([{ role: 'system', content: MASK_NOTICE }, ...messages]);
      }
    });

    it('creates the messages of a body without any', () => {
      const body: Json = {};
      addMaskNotice(body, 'chat_completions');
      expect(body.messages).toEqual([{ role: 'system', content: MASK_NOTICE }]);
    });
  });

  it.each([
    ['responses', 'instructions'],
    ['messages', 'system'],
  ] as const)('adds the note to the text of %s, or stands alone', (mode, field) => {
    const cases = [
      ['rules', joined],
      ['  ', MASK_NOTICE],
      [undefined, MASK_NOTICE],
    ];
    for (const [before, after] of cases) {
      const body: Json = { [field]: before };
      addMaskNotice(body, mode);
      expect(body[field]).toBe(after);
    }
  });

  it('adds a block after the system blocks of a messages body', () => {
    const block = { type: 'text', text: 'rules', cache_control: { type: 'ephemeral' } };
    const body: Json = { system: [block] };
    addMaskNotice(body, 'messages');
    expect(body.system).toEqual([block, { type: 'text', text: MASK_NOTICE }]);
  });
});
