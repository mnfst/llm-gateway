import { createMaskVault, placeholderFor, type MaskVault } from 'manifest-shared';
import { createStreamRestoreFilter, type ResponseRestoreFilter } from '../workflow-response';

type Json = Record<string, unknown>;

const sse = (data: unknown) => `data: ${JSON.stringify(data)}\n\n`;
const chunk = (delta: Json | undefined, finish: string | null = null, index = 0) => ({
  id: 'c1',
  object: 'chat.completion.chunk',
  created: 1,
  model: 'm',
  choices: [{ index, delta, finish_reason: finish }],
});
const payloads = (out: string): Json[] =>
  out
    .split('\n\n')
    .filter((block) => block.startsWith('data: {'))
    .map((block) => JSON.parse(block.slice(6)) as Json);
const deltas = (out: string, index = 0): Json[] =>
  payloads(out).flatMap((data) =>
    (data.choices as { index: number; delta: Json }[])
      .filter((choice) => choice.index === index)
      .map((choice) => choice.delta),
  );
const joined = (out: string, field = 'content', index = 0): string =>
  deltas(out, index)
    .map((delta) => delta[field] ?? '')
    .join('');
const toolArguments = (out: string): string =>
  deltas(out)
    .flatMap((delta) => (delta.tool_calls ?? []) as { function: { arguments: string } }[])
    .map((call) => call.function.arguments)
    .join('');

describe('stream restore filter, chat_completions', () => {
  let vault: MaskVault;
  let filter: ResponseRestoreFilter;

  beforeEach(() => {
    vault = createMaskVault();
    placeholderFor(vault, 'EMAIL', 'jane@acme.com');
    placeholderFor(vault, 'PERSON', 'Ana "Boss"');
    filter = createStreamRestoreFilter(vault, 'chat_completions');
  });

  it('restores a placeholder inside one delta and keeps the rest of the chunk', () => {
    const out = filter.push(sse(chunk({ role: 'assistant', content: 'To [EMAIL_1].' })));
    expect(payloads(out)).toEqual([chunk({ role: 'assistant', content: 'To jane@acme.com.' })]);
    expect(filter.count()).toBe(1);
  });

  it('holds back a placeholder split across deltas until it is whole', () => {
    expect(joined(filter.push(sse(chunk({ content: 'To [EMA' }))))).toBe('To ');
    expect(joined(filter.push(sse(chunk({ content: 'IL_1' }))))).toBe('');
    expect(joined(filter.push(sse(chunk({ content: '] ok' }))))).toBe('jane@acme.com ok');
    expect(filter.count()).toBe(1);
  });

  it.each([1, 2, 7, 40])('gives the same answer when the bytes arrive %i at a time', (size) => {
    const input =
      sse(chunk({ content: 'a [EMAIL' })) +
      sse(chunk({ content: '_1] b' })) +
      sse(chunk({}, 'stop')) +
      'data: [DONE]\n\n';
    let out = '';
    for (let i = 0; i < input.length; i += size) out += filter.push(input.slice(i, i + size));
    out += filter.flush();
    expect(joined(out)).toBe('a jane@acme.com b');
    expect(out.endsWith('data: [DONE]\n\n')).toBe(true);
  });

  it('sends what is still held back with the finish chunk', () => {
    filter.push(sse(chunk({ content: 'see [EMA' })));
    expect(deltas(filter.push(sse(chunk({}, 'stop'))))).toEqual([{ content: '[EMA' }]);
  });

  it('adds the held text after the text of the finish chunk, even without a delta', () => {
    filter.push(sse(chunk({ content: '[' })));
    expect(deltas(filter.push(sse(chunk({ content: 'x [' }, 'stop'))))).toEqual([
      { content: '[x [' },
    ]);
    filter.push(sse(chunk({ content: '[N' })));
    expect(deltas(filter.push(sse(chunk(undefined, 'stop'))))).toEqual([{ content: '[N' }]);
  });

  it('sends held text before [DONE] when no finish reason came', () => {
    filter.push(sse(chunk({ content: 'see [EMA' })));
    const out = filter.push('data: [DONE]\n\n');
    expect(payloads(out)).toEqual([chunk({ content: '[EMA' })]);
    expect(out.endsWith('data: [DONE]\n\n')).toBe(true);
  });

  it('keeps [DONE], comments and unreadable events untouched', () => {
    const input = ': keep-alive\n\ndata: [DONE]\n\ndata: {broken\n\ndata: [1]\n\n';
    expect(filter.push(input)).toBe(input);
  });

  it('restores reasoning and content separately', () => {
    const out =
      filter.push(sse(chunk({ reasoning_content: 'r [EMAIL', content: 'c [PERSON' }))) +
      filter.push(sse(chunk({ reasoning_content: '_1]', content: '_1]' })));
    expect(joined(out, 'reasoning_content')).toBe('r jane@acme.com');
    expect(joined(out)).toBe('c Ana "Boss"');
  });

  it('keeps the choices of one stream apart', () => {
    const out =
      filter.push(sse(chunk({ content: '[EMA' }, null, 0))) +
      filter.push(sse(chunk({ content: '[PERS' }, null, 1))) +
      filter.push(sse(chunk({ content: 'IL_1]' }, null, 0))) +
      filter.push(sse(chunk({ content: 'ON_1]' }, null, 1)));
    expect(joined(out, 'content', 0)).toBe('jane@acme.com');
    expect(joined(out, 'content', 1)).toBe('Ana "Boss"');
  });

  it('restores split tool call arguments as valid JSON', () => {
    const call = (text: string) =>
      sse(chunk({ tool_calls: [{ index: 0, function: { arguments: text } }] }));
    const out = filter.push(call('{"to":"[PERS')) + filter.push(call('ON_1]"}'));
    expect(JSON.parse(toolArguments(out))).toEqual({ to: 'Ana "Boss"' });
  });

  it('sends held tool call arguments with the finish chunk', () => {
    const held = { index: 1, function: { arguments: '["a",[' } };
    filter.push(sse(chunk({ tool_calls: [held] })));
    expect(deltas(filter.push(sse(chunk({}, 'tool_calls'))))).toEqual([
      { tool_calls: [{ index: 1, function: { arguments: '[' } }] },
    ]);
  });

  it('completes a tool call the finish chunk already carries', () => {
    filter.push(sse(chunk({ tool_calls: [{ index: 0, function: { arguments: '[' } }] })));
    const last = chunk({ tool_calls: [{ index: 0 }] }, 'tool_calls');
    expect(toolArguments(filter.push(sse(last)))).toBe('[');
  });

  it('passes chunks without choices or tool arguments through', () => {
    const usage = { id: 'c1', choices: [], usage: { total_tokens: 3 } };
    const odd = { choices: [null, { index: 0, delta: { tool_calls: [null, { index: 0 }] } }] };
    expect(payloads(filter.push(sse(usage) + sse(odd) + sse({ id: 'z' })))).toEqual([
      usage,
      odd,
      { id: 'z' },
    ]);
  });

  it('reads events separated by CRLF, cut anywhere', () => {
    const event = sse(chunk({ content: '[EMAIL_1]' })).replace(/\n/g, '\r\n');
    expect(filter.push(event.slice(0, -1))).toBe('');
    expect(joined(filter.push('\n'))).toBe('jane@acme.com');
  });

  it('restores a last event that has no blank line after it', () => {
    expect(filter.push(sse(chunk({ content: '[EMAIL_1]' })).trimEnd())).toBe('');
    expect(filter.flush()).toBe(sse(chunk({ content: 'jane@acme.com' })));
    expect(filter.flush()).toBe('');
  });

  it('sends held text when the stream just ends', () => {
    filter.push(sse(chunk({ content: 'see [EMA' })));
    expect(payloads(filter.flush())).toEqual([chunk({ content: '[EMA' })]);
  });

  it.each(['data: [DONE]', 'data: {"cut', '\n'])('ends on %j as it came', (rest) => {
    filter.push(rest);
    expect(filter.flush()).toBe(rest);
  });

  it('keeps the other lines of an event it rewrites', () => {
    const lines = 'id: 7\nretry: 10\n: note\n';
    expect(filter.push(lines + sse(chunk({ content: '[EMAIL_1]' })))).toBe(
      lines + sse(chunk({ content: 'jane@acme.com' })),
    );
  });
});
