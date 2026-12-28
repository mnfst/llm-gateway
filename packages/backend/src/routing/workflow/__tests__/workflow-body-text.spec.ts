import type { ProxyApiMode } from '../../proxy/proxy-types';
import {
  WorkflowRequestTexts,
  lastUserText,
  readRequestTexts,
  visitRequestTexts,
} from '../workflow-body-text';

type Json = Record<string, unknown>;

const read = (body: Json, mode: ProxyApiMode) =>
  readRequestTexts(body, mode).map(({ role, message, text }) => `${role}@${message}:${text}`);

/** Rewrites every text to upper case, in place. */
const upper = (body: Json, mode: ProxyApiMode): Json => {
  visitRequestTexts(body, mode, (text) => text.toUpperCase());
  return body;
};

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
    expect(read(body(), 'chat_completions')).toEqual([
      'system@0:rules',
      'user@1:look',
      'assistant@2:a',
      'tool@3:result',
    ]);
  });

  it('rewrites the texts and leaves images, names, ids and tool definitions alone', () => {
    const expected = body();
    const messages = expected.messages as Json[];
    messages[0].content = 'RULES';
    (messages[1].content as Json[])[0].text = 'LOOK';
    messages[2].tool_calls = [{ id: 'call_a', function: { name: 'find', arguments: '{"q":"A"}' } }];
    messages[3].content = 'RESULT';
    expect(upper(body(), 'chat_completions')).toEqual(expected);
  });

  it.each([
    [{}],
    [{ messages: 'nope' }],
    [{ messages: [null, 'text', { role: 'user' }, { role: 'user', content: '' }] }],
    [{ messages: [{ role: 'user', content: [null, 'x', { type: 'text', text: 3 }] }] }],
    [{ messages: [{ role: 'assistant', tool_calls: [null, {}, { function: {} }] }] }],
  ])('reads nothing from an empty or malformed body %j', (malformed) => {
    expect(read(malformed, 'chat_completions')).toEqual([]);
  });

  it('counts an unknown role as the user and a function message as a tool', () => {
    const messages = [
      { role: 'mystery', content: 'a' },
      { role: 'function', content: 'b' },
    ];
    expect(read({ messages }, 'chat_completions')).toEqual(['user@0:a', 'tool@1:b']);
  });

  it('visits the legacy function_call arguments', () => {
    const messages = [{ role: 'assistant', function_call: { name: 'f', arguments: '{"a":"b"}' } }];
    expect(read({ messages }, 'chat_completions')).toEqual(['assistant@0:b']);
  });
});

describe('responses body', () => {
  it('reads instructions and a plain string input', () => {
    expect(read({ instructions: 'rules', input: 'hello' }, 'responses')).toEqual([
      'system@-1:rules',
      'user@0:hello',
    ]);
  });

  it('reads messages, function calls and their outputs, and skips reasoning', () => {
    const input = [
      { role: 'user', content: 'plain' },
      { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'answer' }] },
      {
        type: 'reasoning',
        encrypted_content: 'zzz',
        summary: [{ type: 'summary_text', text: 's' }],
      },
      { type: 'function_call', name: 'f', arguments: '{"a":1}' },
      { type: 'function_call_output', output: 'string output' },
      { type: 'function_call_output', output: [{ type: 'input_text', text: 'part output' }] },
      null,
    ];
    expect(read({ input }, 'responses')).toEqual([
      'user@0:plain',
      'assistant@1:answer',
      'assistant@3:1',
      'tool@4:string output',
      'tool@5:part output',
    ]);
  });

  it('rewrites instructions, string inputs and parts', () => {
    expect(upper({ instructions: 'rules', input: 'hello', model: 'm' }, 'responses')).toEqual({
      instructions: 'RULES',
      input: 'HELLO',
      model: 'm',
    });
    const input = [{ role: 'user', content: [{ type: 'input_text', text: 'hi' }] }];
    expect(upper({ input }, 'responses')).toEqual({
      input: [{ role: 'user', content: [{ type: 'input_text', text: 'HI' }] }],
    });
  });

  it('reads nothing when there is no input', () => {
    expect(read({ input: 12 }, 'responses')).toEqual([]);
  });

  it('visits custom tool calls, as plain text, and their outputs', () => {
    const input = [
      { type: 'custom_tool_call', name: 'patch', input: '{"a":"b"}' },
      { type: 'custom_tool_call_output', output: 'done' },
      { type: 'custom_tool_call_output', output: [{ type: 'input_text', text: 'part' }] },
    ];
    expect(read({ input }, 'responses')).toEqual([
      'assistant@0:{"a":"b"}',
      'tool@1:done',
      'tool@2:part',
    ]);
  });
});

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
          null,
        ],
      },
      'not a message',
    ],
  });

  it('reads system, texts, tool inputs and tool results, but no thinking', () => {
    expect(read(body(), 'messages')).toEqual([
      'system@-1:rules',
      'user@0:hello',
      'assistant@1:calling',
      'assistant@1:x',
      'assistant@1:1',
      'assistant@1:y',
      'tool@2:result',
      'tool@2:plain result',
      'user@2:thanks',
    ]);
  });

  it('rewrites nested tool input values, never their keys or the signed thinking', () => {
    const [, assistant] = upper(body(), 'messages').messages as Json[];
    expect(assistant.content).toEqual([
      { type: 'thinking', thinking: 'hmm', signature: 'sig' },
      { type: 'text', text: 'CALLING' },
      { type: 'tool_use', id: 't1', name: 'f', input: { a: 'X', n: 1, deep: [{ b: 'Y' }, ''] } },
    ]);
  });

  it('reads a plain string system prompt without any message', () => {
    expect(read({ system: 'rules' }, 'messages')).toEqual(['system@-1:rules']);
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
    expect(read({ messages }, 'messages')).toEqual(['user@0:plain', 'user@0:part']);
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

describe('WorkflowRequestTexts', () => {
  const body = () => ({ messages: [{ role: 'user', content: 'hi' }] });

  it('hands back the original body while nothing changed', () => {
    const original = body();
    const texts = new WorkflowRequestTexts(original, undefined, 'chat_completions');
    expect(texts.read()).toEqual([{ role: 'user', message: 0, text: 'hi' }]);
    expect(texts.changed()).toBe(false);
    expect(texts.body()).toBe(original);
    expect(texts.routingBody()).toBe(original);
  });

  it('changes a copy, shared by the provider and routing, and never the original', () => {
    const original = body();
    const texts = new WorkflowRequestTexts(original, original, 'chat_completions');
    texts.rewrite((text) => `${text}!`);
    texts.rewrite((text) => `${text}?`);
    expect(texts.changed()).toBe(true);
    expect(texts.body()).toEqual({ messages: [{ role: 'user', content: 'hi!?' }] });
    expect(texts.routingBody()).toBe(texts.body());
    expect(original).toEqual(body());
  });

  it('changes a separate routing body as well', () => {
    const routing = { messages: [{ role: 'user', content: 'routed' }] };
    const texts = new WorkflowRequestTexts(body(), routing, 'chat_completions');
    texts.rewrite((text) => text.toUpperCase());
    expect(texts.body()).toEqual({ messages: [{ role: 'user', content: 'HI' }] });
    expect(texts.routingBody()).toEqual({ messages: [{ role: 'user', content: 'ROUTED' }] });
    expect(routing.messages[0].content).toBe('routed');
  });
});
