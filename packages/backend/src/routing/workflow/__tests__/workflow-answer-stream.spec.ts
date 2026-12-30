import type { ProxyApiMode } from '../../proxy/proxy-types';
import { readStreamAnswerText } from '../workflow-answer';

type Json = Record<string, unknown>;

const MODES: ProxyApiMode[] = ['chat_completions', 'messages', 'responses'];
const data = (payload: Json) => `data: ${JSON.stringify(payload)}\n\n`;
const event = (payload: Json) => `event: ${String(payload.type)}\n${data(payload)}`;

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
        'Hello\nthinking\n{"city":"Paris"}\n{"n":1}',
      );
    });

    // Good test: what the caller is given to read is not only the content.
    it('reads the reasoning, a refusal, a custom tool input, a legacy call and a transcript', () => {
      const sse = [
        chunk({ reasoning: 'why ', refusal: 'I will ' }),
        chunk({ reasoning: 'not', refusal: 'not' }),
        chunk({ tool_calls: [{ index: 0, custom: { name: 'patch', input: 'raw ' } }] }),
        chunk({ tool_calls: [{ index: 0, custom: { input: 'input' } }] }),
        chunk({ function_call: { name: 'f', arguments: '{"a":' } }),
        chunk({ function_call: { arguments: '1}' } }),
        chunk({ audio: { data: 'AAAA', transcript: 'spo' } }),
        chunk({ audio: { transcript: 'ken' } }),
      ].join('');
      expect(readStreamAnswerText(sse, 'chat_completions')).toBe(
        'I will not\nwhy not\nraw input\n{"a":1}\nspoken',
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
        chunk({ function_call: 'x', audio: 'x', tool_calls: [{ custom: 'x' }, { custom: {} }] }),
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

    it('joins the thinking, text and tool input deltas of each block', () => {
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
      expect(readStreamAnswerText(sse, 'messages')).toBe('hm\nHello\n{"city":"Paris"}');
    });

    it('reads a block that comes whole, or starts with some text', () => {
      const start = (index: number, content_block: Json) =>
        event({ type: 'content_block_start', index, content_block });
      const found = [{ type: 'web_search_result', title: 'Page' }];
      const sse = [
        start(0, { type: 'text', text: 'So: ' }),
        delta(0, { type: 'text_delta', text: 'yes' }),
        start(1, { type: 'web_search_tool_result', content: found }),
        start(2, { type: 'tool_use', id: 't1', name: 'f', input: {} }),
        start(3, { type: 'thinking', thinking: '' }),
      ].join('');
      expect(readStreamAnswerText(sse, 'messages')).toBe('So: \nyes\nPage');
    });

    it('skips what it does not expect', () => {
      const sse = [
        event({ type: 'content_block_delta', index: 0, delta: 'x' }),
        event({ type: 'content_block_start', delta: { type: 'text_delta', text: 'no' } }),
        event({ type: 'content_block_start', index: 0, content_block: 'x' }),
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

    it('joins the deltas of each text: reasoning, output text, arguments of each call', () => {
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
      expect(readStreamAnswerText(sse, 'responses')).toBe(
        'hm\nHello\nOne\n{"city":"Paris"}\n{"n":1}',
      );
    });

    // Good test: sound comes as base64, which a guardrail cannot read; what it says does.
    it('reads every kind of text delta, and of a spoken answer only what it says', () => {
      const piece = (type: string, value: string) => event({ type, item_id: 'i1', delta: value });
      const sse = [
        piece('response.refusal.delta', 'no'),
        piece('response.reasoning_text.delta', 'why'),
        piece('response.custom_tool_call_input.delta', 'raw'),
        piece('response.mcp_call_arguments.delta', '{}'),
        piece('response.audio.delta', 'AAAA'),
        piece('response.audio.transcript.delta', 'spoken'),
        piece('response.output_text.done', 'not a delta'),
        piece('other.output_text.delta', 'not a response'),
      ].join('');
      expect(readStreamAnswerText(sse, 'responses')).toBe('no\nwhy\nraw\n{}\nspoken');
    });

    it('skips what it does not expect', () => {
      const sse = [text(3), args('f1', null), data({ delta: 'no' })].join('');
      expect(readStreamAnswerText(sse, 'responses')).toBe('');
      const bare = data({ type: 'response.output_text.delta', delta: 'ok' });
      expect(readStreamAnswerText(bare, 'responses')).toBe('ok');
    });
  });
});
