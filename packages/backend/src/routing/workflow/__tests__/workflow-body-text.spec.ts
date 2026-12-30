import type { ProxyApiMode } from '../../proxy/proxy-types';
import {
  lastUserText,
  latestTexts,
  readRequestTexts,
  visitRequestTexts,
  type RequestText,
} from '../workflow-body-text';

type Json = Record<string, unknown>;

const read = (body: Json, mode: ProxyApiMode = 'chat_completions') =>
  readRequestTexts(body, mode).map(({ role, message, text }) => `${role}@${message}:${text}`);

/** Rewrites every text to upper case, in place. */
const upper = (body: Json, mode: ProxyApiMode = 'chat_completions'): Json => {
  visitRequestTexts(body, mode, (text) => text.toUpperCase());
  return body;
};
const user = (content: unknown): Json => ({ messages: [{ role: 'user', content }] });

describe('chat_completions body', () => {
  const body = (): Json => ({
    model: 'auto',
    messages: [
      { role: 'developer', content: 'rules' },
      {
        role: 'user',
        content: [
          { type: 'text', text: 'look' },
          { type: 'image_url', image_url: { url: 'https://x.test/a.png' } },
        ],
      },
      {
        role: 'assistant',
        content: null,
        tool_calls: [{ id: 'call_a', function: { name: 'find', arguments: '{"q":"a"}' } }],
      },
      { role: 'tool', tool_call_id: 'call_a', content: 'result' },
    ],
    tools: [{ type: 'function', function: { name: 'find', description: 'finds' } }],
  });

  it('reads every text with its role and message position', () => {
    expect(read(body())).toEqual([
      'system@0:rules',
      'user@1:look',
      'assistant@2:q',
      'assistant@2:a',
      'tool@3:result',
    ]);
  });

  it('rewrites the texts and leaves images, names, ids and tool definitions alone', () => {
    const expected = body();
    const messages = expected.messages as Json[];
    messages[0].content = 'RULES';
    (messages[1].content as Json[])[0].text = 'LOOK';
    messages[2].tool_calls = [{ id: 'call_a', function: { name: 'find', arguments: '{"Q":"A"}' } }];
    messages[3].content = 'RESULT';
    expect(upper(body())).toEqual(expected);
  });

  it.each([
    [{}],
    [{ messages: 'nope' }],
    [{ messages: [null, 'text', { role: 'user' }, { role: 'user', content: '' }] }],
    [{ messages: [{ role: 'user', content: [null, '', 7, { type: 'text', text: 3 }] }] }],
    [{ messages: [{ role: 'user', content: 12 }] }],
    [{ messages: [{ role: 'assistant', tool_calls: [null, {}, { function: {} }] }] }],
    [{ messages: [{ role: 'assistant', audio: 'x', function_call: 'f', tool_calls: 'none' }] }],
  ])('reads nothing from an empty or malformed body %j', (malformed) => {
    expect(read(malformed)).toEqual([]);
  });

  it('counts an unknown role as the user and a function message as a tool', () => {
    const messages = [
      { role: 'mystery', content: 'a' },
      { role: 'function', content: 'b' },
      { role: 'system', content: 'c' },
    ];
    expect(read({ messages })).toEqual(['user@0:a', 'tool@1:b', 'system@2:c']);
  });

  // Good test: a provider reads a part whatever its type says, so a step must read it too.
  it('reads a part whatever its type: none, a refusal, a document, a part inside a part', () => {
    const content = [
      { text: 'no type' },
      'a plain string',
      { type: 'refusal', refusal: 'I will not' },
      { type: 'document', title: 'Title', context: 'Context' },
      { type: 'added_since', content: [{ text: 'inside' }, 'bare'] },
      { type: 'tool_use', input: 'raw input' },
      { type: 'tool_use', input: { to: 'jane' } },
      { type: 'tool_use', input: ['listed'] },
    ];
    expect(read(user(content))).toEqual([
      'user@0:no type',
      'user@0:a plain string',
      'user@0:I will not',
      'user@0:Title',
      'user@0:Context',
      'user@0:inside',
      'user@0:bare',
      'user@0:raw input',
      'user@0:jane',
      'user@0:to',
      'user@0:listed',
    ]);
  });

  it('rewrites a plain string in a list, and a content that is one part', () => {
    expect(upper(user(['a', '', { text: 'b' }]))).toEqual(user(['A', '', { text: 'B' }]));
    expect(upper(user({ type: 'text', text: 'one' }))).toEqual(user({ type: 'text', text: 'ONE' }));
  });

  it.each([
    'image',
    'image_url',
    'input_image',
    'input_audio',
    'audio',
    'file',
    'input_file',
    'thinking',
    'redacted_thinking',
    'container_upload',
  ])('leaves a part of type %s alone, whatever it holds', (type) => {
    const part = { type, text: 'x', title: 'x', input: 'x', content: 'x' };
    expect(read(user([part]))).toEqual([]);
  });

  it('reads what an assistant turn carries beside its content', () => {
    const message = {
      role: 'assistant',
      content: 'said',
      reasoning_content: 'thought',
      reasoning: 'thought again',
      refusal: 'refused',
      audio: { id: 'audio_1', transcript: 'spoken' },
      tool_calls: [{ type: 'custom', custom: { name: 'patch', input: '{"a":"b"}' } }],
      function_call: { name: 'f', arguments: '{"c":"d"}' },
    };
    expect(read({ messages: [message] })).toEqual([
      'assistant@0:said',
      'assistant@0:thought',
      'assistant@0:thought again',
      'assistant@0:refused',
      'assistant@0:spoken',
      'assistant@0:{"a":"b"}',
      'assistant@0:c',
      'assistant@0:d',
    ]);
  });

  it('reads the values of the JSON a tool answered, and plain text as it is', () => {
    const messages = [
      { role: 'tool', content: ' {"found":"jane"}' },
      { role: 'tool', content: [{ type: 'text', text: '["a"]' }] },
      { role: 'tool', content: 'not json' },
      { role: 'user', content: '{"kept":"whole"}' },
    ];
    expect(read({ messages })).toEqual([
      'tool@0:found',
      'tool@0:jane',
      'tool@1:a',
      'tool@2:not json',
      'user@3:{"kept":"whole"}',
    ]);
  });
});

describe('lastUserText', () => {
  it('joins the parts of the last user message and ignores later roles', () => {
    expect(
      lastUserText([
        { role: 'user', message: 0, text: 'old' },
        { role: 'user', message: 2, text: ' one' },
        { role: 'user', message: 2, text: 'two ' },
        { role: 'tool', message: 3, text: 'result' },
      ]),
    ).toBe('one\ntwo');
  });

  it('is empty when the user wrote nothing', () => {
    expect(lastUserText([{ role: 'system', message: 0, text: 'rules' }])).toBe('');
  });
});

describe('latestTexts', () => {
  const entry = (role: RequestText['role'], message: number): RequestText => ({
    role,
    message,
    text: `${role} ${message}`,
  });

  // Good test: "latest" is what the step has not read yet, the tool results after the last
  // user message included, and never the system prompt or an earlier turn.
  it('keeps the last user message and everything after it', () => {
    const texts = [
      entry('system', -1),
      entry('user', 0),
      entry('assistant', 1),
      entry('user', 2),
      entry('user', 2),
      entry('assistant', 3),
      entry('tool', 4),
    ];
    expect(latestTexts(texts).map((kept) => kept.text)).toEqual([
      'user 2',
      'user 2',
      'assistant 3',
      'tool 4',
    ]);
  });

  it('keeps everything, in a list of its own, when no user wrote', () => {
    const texts = [entry('system', -1), entry('assistant', 0), entry('tool', 1)];
    expect(latestTexts(texts)).toEqual(texts);
    expect(latestTexts(texts)).not.toBe(texts);
    expect(latestTexts([])).toEqual([]);
  });
});
