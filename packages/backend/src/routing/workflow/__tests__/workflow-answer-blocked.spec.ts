import { createMaskVault } from 'manifest-shared';
import type { ProxyApiMode } from '../../proxy/proxy-types';
import { readAnswerText, readStreamAnswerText } from '../workflow-answer';
import { blockedAnswerJson, blockedAnswerStream } from '../workflow-blocked-answer';
import { createStreamRestoreFilter } from '../workflow-response';

type Json = Record<string, unknown>;

const MODES: ProxyApiMode[] = ['chat_completions', 'messages', 'responses'];
const NOW = 1_800_000_000;
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/;
const HEX = /[0-9a-f]{32}/;

const part = (text: string) => ({ type: 'output_text', text, annotations: [] });
const item = (text: string) => ({
  type: 'message',
  id: 'msg_blocked',
  status: 'completed',
  role: 'assistant',
  content: [part(text)],
});

/** The events of a stream: `[name, payload]`, the payload as text when it is not JSON. */
const events = (sse: string): [string | null, Json | string][] =>
  sse
    .split('\n\n')
    .filter(Boolean)
    .map((block) => {
      const lines = block.split('\n');
      const name = lines.find((line) => line.startsWith('event: '))?.slice(7) ?? null;
      const payload = lines.find((line) => line.startsWith('data: '))?.slice(6) ?? '';
      return [name, payload.startsWith('{') ? (JSON.parse(payload) as Json) : payload];
    });

beforeEach(() => {
  jest.spyOn(Date, 'now').mockReturnValue(NOW * 1000 + 999);
});

afterEach(() => {
  jest.restoreAllMocks();
});

describe('blockedAnswerJson', () => {
  it.each(MODES)('gives back the message alone, whatever the answer was (%s)', (mode) => {
    const originals = [
      undefined,
      null,
      'text',
      [],
      {},
      { choices: [{ message: { content: 'secret', tool_calls: [{ function: {} }] } }] },
      { content: [{ type: 'text', text: 'secret' }] },
      { output: [{ type: 'function_call', arguments: 'secret' }], output_text: 'secret' },
    ];
    for (const original of originals) {
      expect(readAnswerText(blockedAnswerJson(original, mode, 'msg'), mode)).toBe('msg');
    }
  });

  it('keeps the envelope of a chat completion', () => {
    const usage = { prompt_tokens: 3, completion_tokens: 5, total_tokens: 8 };
    const tool_calls = [{ id: 'c1', type: 'function', function: { name: 'a', arguments: '{}' } }];
    const original = {
      id: 'chatcmpl-1',
      object: 'chat.completion',
      created: 123,
      model: 'gpt-x',
      choices: [
        { index: 0, message: { role: 'assistant', content: 'secret', tool_calls } },
        { index: 1, message: { role: 'assistant', content: 'other' }, finish_reason: 'stop' },
      ],
      usage,
      system_fingerprint: 'fp',
    };
    const copy: unknown = JSON.parse(JSON.stringify(original));
    expect(blockedAnswerJson(original, 'chat_completions', 'Stopped.')).toEqual({
      id: 'chatcmpl-1',
      object: 'chat.completion',
      created: 123,
      model: 'gpt-x',
      choices: [
        {
          index: 0,
          message: { role: 'assistant', content: 'Stopped.' },
          finish_reason: 'content_filter',
        },
      ],
      usage,
      system_fingerprint: 'fp',
    });
    expect(original).toEqual(copy);
  });

  it('builds a chat completion from nothing', () => {
    const answer = blockedAnswerJson(null, 'chat_completions', 'Stopped.');
    expect(answer).toEqual({
      id: expect.stringMatching(new RegExp(`^chatcmpl-manifest-${UUID.source}$`)),
      object: 'chat.completion',
      created: NOW,
      model: 'manifest',
      choices: [
        {
          index: 0,
          message: { role: 'assistant', content: 'Stopped.' },
          finish_reason: 'content_filter',
        },
      ],
    });
  });

  it('keeps the envelope of a message', () => {
    const usage = { input_tokens: 3, output_tokens: 5 };
    const original = {
      id: 'msg_1',
      type: 'message',
      role: 'assistant',
      model: 'claude-x',
      content: [
        { type: 'thinking', thinking: 'hm', signature: 's' },
        { type: 'tool_use', id: 't1', name: 'a', input: {} },
      ],
      stop_reason: 'tool_use',
      stop_sequence: 'END',
      usage,
    };
    expect(blockedAnswerJson(original, 'messages', 'Stopped.')).toEqual({
      id: 'msg_1',
      type: 'message',
      role: 'assistant',
      model: 'claude-x',
      content: [{ type: 'text', text: 'Stopped.' }],
      stop_reason: 'end_turn',
      stop_sequence: null,
      usage,
    });
  });

  it('builds a message from nothing', () => {
    expect(blockedAnswerJson('x', 'messages', 'Stopped.')).toEqual({
      id: expect.stringMatching(new RegExp(`^msg_${HEX.source}$`)),
      type: 'message',
      role: 'assistant',
      model: 'manifest',
      content: [{ type: 'text', text: 'Stopped.' }],
      stop_reason: 'end_turn',
      stop_sequence: null,
      usage: { input_tokens: 0, output_tokens: 0 },
    });
  });

  it('keeps the envelope of a response', () => {
    const usage = { input_tokens: 3, output_tokens: 5, total_tokens: 8 };
    const original = {
      id: 'resp_1',
      object: 'response',
      created_at: 123,
      status: 'incomplete',
      incomplete_details: { reason: 'max_output_tokens' },
      model: 'gpt-x',
      output: [
        { type: 'reasoning', id: 'r1', summary: [] },
        { type: 'function_call', id: 'f1', name: 'a', arguments: '{}' },
      ],
      output_text: 'secret',
      usage,
    };
    expect(blockedAnswerJson(original, 'responses', 'Stopped.')).toEqual({
      id: 'resp_1',
      object: 'response',
      created_at: 123,
      status: 'completed',
      incomplete_details: null,
      model: 'gpt-x',
      output: [item('Stopped.')],
      output_text: 'Stopped.',
      usage,
    });
  });

  it('adds no field to a response that did not have it', () => {
    const answer = blockedAnswerJson({ id: 'resp_1', model: 'gpt-x' }, 'responses', 'Stopped.');
    expect(answer).toEqual({
      id: 'resp_1',
      object: 'response',
      created_at: NOW,
      status: 'completed',
      model: 'gpt-x',
      output: [item('Stopped.')],
    });
  });

  it('builds a response from nothing', () => {
    expect(blockedAnswerJson([], 'responses', 'Stopped.')).toEqual({
      id: expect.stringMatching(new RegExp(`^resp_${HEX.source}$`)),
      object: 'response',
      created_at: NOW,
      status: 'completed',
      model: 'manifest',
      output: [item('Stopped.')],
    });
  });
});

describe('blockedAnswerStream', () => {
  const meta = { id: 'id-1', model: 'model-x' };

  it.each(MODES)('streams the message as the whole answer (%s)', (mode) => {
    expect(readStreamAnswerText(blockedAnswerStream(mode, 'msg', {}), mode)).toBe('msg');
    const text = 'Line one\n"two" \u00e9\u{1F600}';
    expect(readStreamAnswerText(blockedAnswerStream(mode, text, meta), mode)).toBe(text);
  });

  it.each(MODES)('is a stream the gateway reads back unchanged (%s)', (mode) => {
    const stream = blockedAnswerStream(mode, 'Stopped.', meta);
    const filter = createStreamRestoreFilter(createMaskVault(), mode);
    expect(filter.push(stream) + filter.flush()).toBe(stream);
    expect(stream.endsWith('\n\n')).toBe(true);
  });

  it('streams chat completion chunks, then [DONE]', () => {
    const head = { id: 'id-1', object: 'chat.completion.chunk', created: NOW, model: 'model-x' };
    const first = { role: 'assistant', content: 'Stopped.' };
    expect(events(blockedAnswerStream('chat_completions', 'Stopped.', meta))).toEqual([
      [null, { ...head, choices: [{ index: 0, delta: first, finish_reason: null }] }],
      [null, { ...head, choices: [{ index: 0, delta: {}, finish_reason: 'content_filter' }] }],
      [null, '[DONE]'],
    ]);
  });

  it('streams the events of a message', () => {
    const message = {
      id: 'id-1',
      type: 'message',
      role: 'assistant',
      model: 'model-x',
      content: [],
      stop_reason: null,
      stop_sequence: null,
      usage: { input_tokens: 0, output_tokens: 0 },
    };
    const end = { stop_reason: 'end_turn', stop_sequence: null };
    const expected: Json[] = [
      { type: 'message_start', message },
      { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
      { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'Stopped.' } },
      { type: 'content_block_stop', index: 0 },
      { type: 'message_delta', delta: end, usage: { output_tokens: 0 } },
      { type: 'message_stop' },
    ];
    expect(events(blockedAnswerStream('messages', 'Stopped.', meta))).toEqual(
      expected.map((data) => [data.type, data]),
    );
  });

  it('streams the events of a response, numbered from 0', () => {
    const at = { item_id: 'msg_blocked', output_index: 0, content_index: 0 };
    const open = { id: 'id-1', object: 'response', created_at: NOW, model: 'model-x' };
    const response = { ...open, status: 'in_progress', output: [] };
    const done = { ...open, status: 'completed', output: [item('Stopped.')] };
    const added = { ...item(''), status: 'in_progress', content: [] };
    const expected: Json[] = [
      { type: 'response.created', response },
      { type: 'response.in_progress', response },
      { type: 'response.output_item.added', output_index: 0, item: added },
      { type: 'response.content_part.added', ...at, part: part('') },
      { type: 'response.output_text.delta', ...at, delta: 'Stopped.' },
      { type: 'response.output_text.done', ...at, text: 'Stopped.' },
      { type: 'response.content_part.done', ...at, part: part('Stopped.') },
      { type: 'response.output_item.done', output_index: 0, item: item('Stopped.') },
      { type: 'response.completed', response: done },
    ];
    expect(events(blockedAnswerStream('responses', 'Stopped.', meta))).toEqual(
      expected.map((data, index) => [data.type, { ...data, sequence_number: index }]),
    );
  });

  it('gives an id and a model to a stream that has none', () => {
    const [[, chat]] = events(blockedAnswerStream('chat_completions', 'x', {}));
    expect(chat).toMatchObject({
      id: expect.stringMatching(new RegExp(`^chatcmpl-manifest-${UUID.source}$`)),
      model: 'manifest',
    });
    const [[, start]] = events(blockedAnswerStream('messages', 'x', { id: '', model: '' }));
    expect((start as Json).message).toMatchObject({
      id: expect.stringMatching(new RegExp(`^msg_${HEX.source}$`)),
      model: 'manifest',
    });
    const all = events(blockedAnswerStream('responses', 'x', {}));
    const ids = [0, 1, 8].map((index) => ((all[index][1] as Json).response as Json).id);
    expect(ids[0]).toMatch(new RegExp(`^resp_${HEX.source}$`));
    expect(new Set(ids).size).toBe(1);
    expect((all[8][1] as Json).response).toMatchObject({ model: 'manifest' });
  });
});
