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

    it.each(['system', 'developer'])(
      'adds a text part to a first %s message written in parts',
      (role) => {
        const part = { type: 'text', text: 'rules', cache_control: { type: 'ephemeral' } };
        const first = { role, content: [part] };
        const body: Json = { messages: [first, user] };
        addMaskNotice(body, 'chat_completions');
        expect(body.messages).toEqual([
          { role, content: [part, { type: 'text', text: MASK_NOTICE }] },
          user,
        ]);
        expect(first.content).toEqual([part]);
      },
    );

    it('puts a system message first when there is none to add the text to', () => {
      const empty = { role: 'system', content: null };
      for (const messages of [[user], [empty, user], [user, { role: 'system', content: 'late' }]]) {
        const body: Json = { messages };
        addMaskNotice(body, 'chat_completions');
        expect(body.messages).toEqual([{ role: 'system', content: MASK_NOTICE }, ...messages]);
      }
    });

    // Good test: a model that takes its instructions as `developer` refuses a `system` message.
    it('writes the note as developer in a conversation that has a developer message', () => {
      const messages = [user, null, { role: 'developer', content: 'late rules' }];
      const body: Json = { messages };
      addMaskNotice(body, 'chat_completions');
      expect(body.messages).toEqual([{ role: 'developer', content: MASK_NOTICE }, ...messages]);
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
