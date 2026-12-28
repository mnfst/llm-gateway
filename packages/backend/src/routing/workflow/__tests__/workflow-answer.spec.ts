import type { ProxyApiMode } from '../../proxy/proxy-types';
import { readAnswerText, readStreamAnswerText } from '../workflow-answer';

type Json = Record<string, unknown>;

const MODES: ProxyApiMode[] = ['chat_completions', 'messages', 'responses'];
const data = (payload: Json) => `data: ${JSON.stringify(payload)}\n\n`;
const event = (payload: Json) => `event: ${String(payload.type)}\n${data(payload)}`;

describe('readAnswerText', () => {
  it.each(MODES)('reads nothing from what is not an answer (%s)', (mode) => {
    for (const value of [null, undefined, 'text', 3, [], {}, { choices: 'x', content: 3 }]) {
      expect(readAnswerText(value, mode)).toBe('');
    }
  });

  describe('chat completions', () => {
    const answer = (message: unknown, more: Json = {}) => ({ choices: [{ message, ...more }] });

    it('reads the text and the arguments of the tool calls', () => {
      const tool_calls = [
        { id: 'c1', type: 'function', function: { name: 'a', arguments: '{"city":"Paris"}' } },
        { id: 'c2', type: 'function', function: { name: 'b', arguments: '{"n":1}' } },
      ];
      const message = { role: 'assistant', content: 'Hello', tool_calls };
      expect(readAnswerText(answer(message), 'chat_completions')).toBe(
        'Hello\n{"city":"Paris"}\n{"n":1}',
      );
    });

    it('reads the text parts of a content list and leaves the reasoning out', () => {
      const content = [
        { type: 'text', text: 'One' },
        { type: 'image_url', image_url: { url: 'x' }, text: 'not this' },
        { type: 'text', text: 'Two' },
      ];
      const message = { content, reasoning_content: 'thinking', reasoning: 'more' };
      expect(readAnswerText(answer(message), 'chat_completions')).toBe('One\nTwo');
    });

    it('reads every choice', () => {
      const json = { choices: [{ message: { content: 'A' } }, { message: { content: 'B' } }] };
      expect(readAnswerText(json, 'chat_completions')).toBe('A\nB');
    });

    it('skips what it does not expect', () => {
      const tool_calls = ['x', { function: 'x' }, { function: { arguments: 3 } }, {}];
      expect(readAnswerText(answer({ content: null, tool_calls }), 'chat_completions')).toBe('');
      expect(readAnswerText(answer('text'), 'chat_completions')).toBe('');
      expect(readAnswerText({ choices: ['x', null] }, 'chat_completions')).toBe('');
      const parts = ['x', { type: 'text', text: 3 }, { type: 'text', text: '' }];
      expect(readAnswerText(answer({ content: parts }), 'chat_completions')).toBe('');
    });
  });

  describe('messages', () => {
    it('reads the text blocks and the input of the tool calls, not the thinking', () => {
      const content = [
        { type: 'thinking', thinking: 'hm', signature: 's' },
        { type: 'text', text: 'Hello' },
        { type: 'tool_use', id: 't1', name: 'a', input: { city: 'Paris' } },
        { type: 'redacted_thinking', data: 'x' },
        { type: 'text', text: 'Bye' },
      ];
      expect(readAnswerText({ content }, 'messages')).toBe('Hello\n{"city":"Paris"}\nBye');
    });

    it('skips what it does not expect', () => {
      const loop: Json = {};
      loop.self = loop;
      const content = [
        'x',
        { type: 'text', text: 3 },
        { type: 'tool_use' },
        { type: 'tool_use', input: loop },
        { type: 'tool_use', input: { big: BigInt(1) } },
      ];
      expect(readAnswerText({ content }, 'messages')).toBe('');
    });
  });

  describe('responses', () => {
    it('reads the output text and the arguments of the function calls, not the reasoning', () => {
      const output = [
        { type: 'reasoning', summary: [{ type: 'summary_text', text: 'hm' }] },
        {
          type: 'message',
          content: [
            { type: 'output_text', text: 'Hello' },
            { type: 'refusal', refusal: 'no', text: 'not this' },
            { type: 'output_text', text: 'Bye' },
          ],
        },
        { type: 'function_call', name: 'a', arguments: '{"city":"Paris"}' },
      ];
      expect(readAnswerText({ output }, 'responses')).toBe('Hello\nBye\n{"city":"Paris"}');
    });

    it('skips what it does not expect', () => {
      const output = [
        'x',
        { type: 'message', content: 'text' },
        { type: 'message', content: ['x', { type: 'output_text', text: 3 }] },
        { type: 'function_call', arguments: { a: 1 } },
        { type: 'web_search_call', arguments: 'x', content: [{ type: 'output_text', text: 'x' }] },
      ];
      expect(readAnswerText({ output }, 'responses')).toBe('');
    });
  });
});

describe('readStreamAnswerText', () => {
  it.each(MODES)('reads nothing from a stream without text (%s)', (mode) => {
    expect(readStreamAnswerText('', mode)).toBe('');
    const noise = ': keep-alive\n\ndata: [DONE]\n\ndata: {broken\n\ndata: "text"\n\nretry: 5\n\n';
    expect(readStreamAnswerText(noise, mode)).toBe('');
    expect(readStreamAnswerText(data({ type: 'ping' }), mode)).toBe('');
  });

  describe('chat completions', () => {
    const chunk = (delta: unknown, index?: number) => data({ choices: [{ index, delta }] });
    const call = (index: number | undefined, args: unknown) => ({
      tool_calls: [{ index, function: { arguments: args } }],
    });

    it('joins the text deltas, and the argument deltas of each tool call', () => {
      const sse = [
        ': comment\n\n',
        chunk({ role: 'assistant', content: 'Hel' }),
        chunk({ content: 'lo', reasoning_content: 'thinking' }),
        chunk(call(0, '{"city":')),
        chunk(call(1, '{"n"')),
        chunk(call(0, '"Paris"}')),
        chunk(call(1, ':1}')),
        data({ choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] }),
        'data: [DONE]\n\n',
      ].join('');
      expect(readStreamAnswerText(sse, 'chat_completions')).toBe(
        'Hello\n{"city":"Paris"}\n{"n":1}',
      );
    });

    it('keeps the choices apart', () => {
      const sse = [chunk({ content: 'A' }, 0), chunk({ content: 'B' }, 1), chunk({ content: 'a' })];
      expect(readStreamAnswerText(sse.join(''), 'chat_completions')).toBe('Aa\nB');
    });

    it('skips what it does not expect', () => {
      const sse = [
        data({ choices: ['x', { delta: 'x' }, { delta: { content: 3 } }] }),
        chunk({ tool_calls: ['x', { function: 'x' }, { index: 2, function: { arguments: 3 } }] }),
        chunk(call(undefined, 'ok')),
      ].join('');
      expect(readStreamAnswerText(sse, 'chat_completions')).toBe('ok');
    });

    it('reads CRLF lines, a last event without a blank line and events without one between', () => {
      const one = JSON.stringify({ choices: [{ delta: { content: 'a' } }] });
      const two = JSON.stringify({ choices: [{ delta: { content: 'b' } }] });
      const sse = `data: ${one}\r\n\r\ndata:${two}\r\n\r\ndata: ${one}\ndata: {broken\ndata: ${two}`;
      expect(readStreamAnswerText(sse, 'chat_completions')).toBe('abab');
    });

    it('reads a payload spread over several data lines', () => {
      const sse = 'data: {"choices":\ndata: [{"delta":{"content":"hi"}}]}\n\n';
      expect(readStreamAnswerText(sse, 'chat_completions')).toBe('hi');
    });
  });

  describe('messages', () => {
    const delta = (index: number | undefined, value: Json) =>
      event({ type: 'content_block_delta', index, delta: value });

    it('joins the text and tool input deltas of each block, not the thinking', () => {
      const sse = [
        event({ type: 'message_start', message: { content: [] } }),
        delta(0, { type: 'thinking_delta', thinking: 'hm' }),
        delta(0, { type: 'signature_delta', signature: 's' }),
        delta(1, { type: 'text_delta', text: 'Hel' }),
        'event: ping\ndata: {"type":"ping"}\n\n',
        delta(1, { type: 'text_delta', text: 'lo' }),
        event({ type: 'content_block_stop', index: 1 }),
        delta(2, { type: 'input_json_delta', partial_json: '{"city":' }),
        delta(2, { type: 'input_json_delta', partial_json: '"Paris"}' }),
        event({ type: 'message_delta', delta: { stop_reason: 'tool_use' } }),
        event({ type: 'message_stop' }),
      ].join('');
      expect(readStreamAnswerText(sse, 'messages')).toBe('Hello\n{"city":"Paris"}');
    });

    it('skips what it does not expect', () => {
      const sse = [
        event({ type: 'content_block_delta', index: 0, delta: 'x' }),
        event({ type: 'content_block_start', delta: { type: 'text_delta', text: 'no' } }),
        delta(0, { type: 'text_delta', text: 3 }),
        delta(0, { type: 'input_json_delta', partial_json: null }),
        delta(undefined, { type: 'text_delta', text: 'ok' }),
      ].join('');
      expect(readStreamAnswerText(sse, 'messages')).toBe('ok');
    });
  });

  describe('responses', () => {
    const text = (value: unknown, content_index = 0) =>
      event({
        type: 'response.output_text.delta',
        item_id: 'm1',
        output_index: 0,
        content_index,
        delta: value,
      });
    const args = (item_id: string, value: unknown) =>
      event({ type: 'response.function_call_arguments.delta', item_id, delta: value });

    it('joins the text deltas of each part and the argument deltas of each call', () => {
      const sse = [
        event({ type: 'response.created', response: { output: [] } }),
        event({ type: 'response.reasoning_summary_text.delta', item_id: 'r1', delta: 'hm' }),
        text('Hel'),
        text('One', 1),
        text('lo'),
        event({ type: 'response.output_text.done', item_id: 'm1', text: 'Hello' }),
        args('f1', '{"city":'),
        args('f2', '{"n"'),
        args('f1', '"Paris"}'),
        args('f2', ':1}'),
        event({ type: 'response.completed', response: { output: [] } }),
      ].join('');
      expect(readStreamAnswerText(sse, 'responses')).toBe('Hello\nOne\n{"city":"Paris"}\n{"n":1}');
    });

    it('skips what it does not expect', () => {
      const sse = [text(3), args('f1', null), data({ delta: 'no' })].join('');
      expect(readStreamAnswerText(sse, 'responses')).toBe('');
      const bare = data({ type: 'response.output_text.delta', delta: 'ok' });
      expect(readStreamAnswerText(bare, 'responses')).toBe('ok');
    });
  });
});
