import { createMaskVault, placeholderFor } from 'manifest-shared';
import { createStreamRestoreFilter, type ResponseRestoreFilter } from '../workflow-response';

type Json = Record<string, unknown>;

const sse = (data: Json) => `event: ${String(data.type)}\ndata: ${JSON.stringify(data)}\n\n`;
const at = { item_id: 'i1', output_index: 0, content_index: 0 };
const delta = (value: string, seq: number): Json => ({
  type: 'response.output_text.delta',
  ...at,
  delta: value,
  sequence_number: seq,
});
const done = (value: string, seq: number): Json => ({
  type: 'response.output_text.done',
  ...at,
  text: value,
  sequence_number: seq,
});
const payloads = (out: string): Json[] =>
  out
    .split('\n\n')
    .filter(Boolean)
    .map((entry) => JSON.parse(entry.slice(entry.indexOf('data: ') + 6)) as Json);

describe('stream restore filter, responses', () => {
  let filter: ResponseRestoreFilter;

  beforeEach(() => {
    const vault = createMaskVault();
    placeholderFor(vault, 'EMAIL', 'jane@acme.com');
    placeholderFor(vault, 'PERSON', 'Ana "Boss"');
    filter = createStreamRestoreFilter(vault, 'responses');
  });

  it('restores split text deltas and the finished text, counted once', () => {
    expect(filter.push(sse(delta('To [EMA', 1)))).toBe(sse(delta('To ', 1)));
    expect(filter.push(sse(delta('IL_1]', 2)))).toBe(sse(delta('jane@acme.com', 2)));
    expect(filter.push(sse(done('To [EMAIL_1]', 3)))).toBe(sse(done('To jane@acme.com', 3)));
    expect(filter.count()).toBe(1);
  });

  it('restores function call arguments as valid JSON, in deltas and when done', () => {
    const type = 'response.function_call_arguments';
    const call = { item_id: 'f', output_index: 1 };
    const out =
      filter.push(sse({ type: `${type}.delta`, ...call, delta: '{"to":"[PERSON' })) +
      filter.push(sse({ type: `${type}.delta`, ...call, delta: '_1]"}' })) +
      filter.push(sse({ type: `${type}.done`, ...call, arguments: '{"to":"[PERSON_1]"}' }));
    const [first, second, last] = payloads(out);
    expect(JSON.parse(`${String(first.delta)}${String(second.delta)}`)).toEqual({
      to: 'Ana "Boss"',
    });
    expect(JSON.parse(String(last.arguments))).toEqual({ to: 'Ana "Boss"' });
  });

  it('restores the whole response of the final event', () => {
    const content = [{ type: 'output_text', text: 'Hi [EMAIL_1]' }];
    const [event] = payloads(
      filter.push(sse({ type: 'response.completed', response: { output: [{ content }] } })),
    );
    expect(event.response).toEqual({
      output: [{ content: [{ type: 'output_text', text: 'Hi jane@acme.com' }] }],
    });
    // No delta carried it: the finished item is what counts.
    expect(filter.count()).toBe(1);
  });

  it('sends held text in one more delta before the done event and renumbers what follows', () => {
    filter.push(sse(delta('see [EMA', 5)));
    const events = payloads(
      filter.push(
        sse(done('see [EMA', 6)) + sse({ type: 'response.completed', sequence_number: 7 }),
      ),
    );
    expect(events.map((event) => event.type)).toEqual([
      'response.output_text.delta',
      'response.output_text.done',
      'response.completed',
    ]);
    expect(events[0]).toMatchObject({ ...at, delta: '[EMA' });
    expect(events.map((event) => event.sequence_number)).toEqual([6, 7, 8]);
  });

  it('numbers without a gap when other events and a second flush come in between', () => {
    const other = { ...delta('x [', 2), item_id: 'i2' };
    const out =
      filter.push(sse(delta('a [', 1))) +
      filter.push(sse(other)) +
      filter.push(sse(done('a [', 3))) +
      filter.push(sse({ ...done('x [', 4), item_id: 'i2' })) +
      filter.push(sse({ type: 'response.completed', sequence_number: 5 }));
    expect(payloads(out).map((event) => event.sequence_number)).toEqual([1, 2, 3, 4, 5, 6, 7]);
  });

  it('sends held text without an event name when the stream has none', () => {
    const bare = (data: Json) => `data: ${JSON.stringify(data)}\n\n`;
    filter.push(bare(delta('[', 1)));
    expect(filter.push(bare(done('[', 2)))).not.toContain('event:');
  });

  it('passes events without text or number through', () => {
    const created = sse({ type: 'response.created', response: { id: 'r' } });
    const untyped = 'data: {"hello":1}\n\n';
    expect(filter.push(created + untyped)).toBe(created + untyped);
    expect(filter.count()).toBe(0);
  });

  it.each(['response.reasoning_summary_text.delta', 'response.custom_tool_call_input.delta'])(
    'restores a placeholder cut between two deltas of %s',
    (type) => {
      const out = filter.push(sse({ type, delta: 'for [PERS' }) + sse({ type, delta: 'ON_1]' }));
      expect(payloads(out).map((event) => event.delta)).toEqual(['for ', 'Ana "Boss"']);
    },
  );

  it('keeps the parts of a reasoning summary apart', () => {
    const part = (summary_index: number, text: string) =>
      sse({ type: 'response.reasoning_summary_text.delta', summary_index, delta: text });
    const out = filter.push(part(0, '[EMA') + part(1, 'IL_1]') + part(0, 'IL_1]'));
    expect(payloads(out).map((event) => event.delta)).toEqual(['', 'IL_1]', 'jane@acme.com']);
  });
});
