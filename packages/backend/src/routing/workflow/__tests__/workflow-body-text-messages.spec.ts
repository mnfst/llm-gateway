import { readRequestTexts, visitRequestTexts } from '../workflow-body-text';

type Json = Record<string, unknown>;

const read = (body: Json) =>
  readRequestTexts(body, 'messages').map(({ role, message, text }) => `${role}@${message}:${text}`);
const upper = (body: Json): Json => {
  visitRequestTexts(body, 'messages', (text) => text.toUpperCase());
  return body;
};

describe('messages body', () => {
  const body = (): Json => ({
    system: [{ type: 'text', text: 'rules', cache_control: { type: 'ephemeral' } }],
    messages: [
      { role: 'user', content: 'hello' },
      {
        role: 'assistant',
        content: [
          { type: 'thinking', thinking: 'hmm', signature: 'sig' },
          { type: 'text', text: 'calling' },
          {
            type: 'tool_use',
            id: 't1',
            name: 'f',
            input: { a: 'x', n: 1, deep: [{ b: 'y' }, ''] },
          },
        ],
      },
      {
        role: 'user',
        content: [
          { type: 'tool_result', tool_use_id: 't1', content: [{ type: 'text', text: 'result' }] },
          { type: 'tool_result', tool_use_id: 't2', content: 'plain result' },
          { type: 'text', text: 'thanks' },
          'a plain string',
          '',
          null,
        ],
      },
      'not a message',
    ],
  });

  it('reads system, texts, tool inputs with their keys and tool results, but no thinking', () => {
    expect(read(body())).toEqual([
      'system@-1:rules',
      'user@0:hello',
      'assistant@1:calling',
      'assistant@1:x',
      'assistant@1:1',
      'assistant@1:y',
      'assistant@1:b',
      'assistant@1:a',
      'assistant@1:n',
      'assistant@1:deep',
      'tool@2:result',
      'tool@2:plain result',
      'user@2:thanks',
      'user@2:a plain string',
    ]);
  });

  it('rewrites nested tool input values and keys, never the signed thinking', () => {
    const [, assistant, user] = upper(body()).messages as Json[];
    expect(assistant.content).toEqual([
      { type: 'thinking', thinking: 'hmm', signature: 'sig' },
      { type: 'text', text: 'CALLING' },
      { type: 'tool_use', id: 't1', name: 'f', input: { A: 'X', N: 1, DEEP: [{ B: 'Y' }, ''] } },
    ]);
    expect((user.content as unknown[]).slice(3)).toEqual(['A PLAIN STRING', '', null]);
  });

  it('reads a plain string system prompt without any message', () => {
    expect(read({ system: 'rules' })).toEqual(['system@-1:rules']);
    expect(read({ system: 'rules', messages: 'nope' })).toEqual(['system@-1:rules']);
  });

  it('counts the result of any tool as the tool speaking, and reads its JSON as values', () => {
    const content = [
      { type: 'web_search_tool_result', content: [{ type: 'web_search_result', title: 'Page' }] },
      { type: 'tool_result', content: '{"to":"jane"}' },
      { type: 'text', text: '{"kept":"whole"}' },
    ];
    expect(read({ messages: [{ role: 'user', content }] })).toEqual([
      'tool@0:Page',
      'tool@0:to',
      'tool@0:jane',
      'user@0:{"kept":"whole"}',
    ]);
  });

  it('visits documents given as text, not as a file', () => {
    const sources = [
      { type: 'text', media_type: 'text/plain', data: 'plain' },
      { type: 'content', content: [{ type: 'text', text: 'part' }] },
      { type: 'base64', media_type: 'application/pdf', data: 'JVBERi0=' },
    ];
    const content = [
      ...sources.map((source) => ({ type: 'document', source })),
      { type: 'document' },
    ];
    const messages = [{ role: 'user', content }];
    expect(read({ messages })).toEqual(['user@0:plain', 'user@0:part']);
  });
});
