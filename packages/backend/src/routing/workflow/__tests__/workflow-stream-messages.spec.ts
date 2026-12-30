import { createMaskVault, placeholderFor } from 'manifest-shared';
import { createStreamRestoreFilter, type ResponseRestoreFilter } from '../workflow-response';

type Json = Record<string, unknown>;

const sse = (data: Json) => `event: ${String(data.type)}\ndata: ${JSON.stringify(data)}\n\n`;
const block = (delta: Json, index = 0): Json => ({ type: 'content_block_delta', index, delta });
const text = (value: string, index = 0) => block({ type: 'text_delta', text: value }, index);
const input = (value: string, index = 0) =>
  block({ type: 'input_json_delta', partial_json: value }, index);
const stop = (index = 0): Json => ({ type: 'content_block_stop', index });

describe('stream restore filter, messages', () => {
  let filter: ResponseRestoreFilter;

  beforeEach(() => {
    const vault = createMaskVault();
    placeholderFor(vault, 'EMAIL', 'jane@acme.com');
    placeholderFor(vault, 'PERSON', 'Ana "Boss"');
    filter = createStreamRestoreFilter(vault, 'messages');
  });

  it('restores split text and keeps the event names', () => {
    expect(filter.push(sse(text('To [EMA')))).toBe(sse(text('To ')));
    expect(filter.push(sse(text('IL_1]!')))).toBe(sse(text('jane@acme.com!')));
    expect(filter.count()).toBe(1);
  });

  it('restores split tool input as valid JSON', () => {
    const first = filter.push(sse(input('{"to":"[PERSON')));
    expect(first).toBe(sse(input('{"to":"')));
    expect(filter.push(sse(input('_1]"}')))).toBe(sse(input('Ana \\"Boss\\""}')));
  });

  it('sends held text in one more delta before the block stops', () => {
    filter.push(sse(text('see [EMA', 2)));
    expect(filter.push(sse(stop(2)))).toBe(sse(text('[EMA', 2)) + sse(stop(2)));
  });

  it('sends held tool input before the block stops, without a name when the stream has none', () => {
    const bare = (data: Json) => `data: ${JSON.stringify(data)}\n\n`;
    filter.push(bare(input('[')));
    expect(filter.push(bare(stop()))).toBe(bare(input('[')) + bare(stop()));
  });

  it('adds nothing when a block stops with nothing held back', () => {
    filter.push(sse(text('done')));
    expect(filter.push(sse(stop()))).toBe(sse(stop()));
  });

  it('keeps blocks apart', () => {
    filter.push(sse(text('[EMA', 0)));
    expect(filter.push(sse(text('IL_1]', 1)))).toBe(sse(text('IL_1]', 1)));
    expect(filter.push(sse(text('IL_1]', 0)))).toBe(sse(text('jane@acme.com', 0)));
  });

  it('never changes signed thinking, nor the other events', () => {
    const untouched =
      sse({ type: 'message_start', message: { id: 'm' } }) +
      sse(block({ type: 'thinking_delta', thinking: 'for [EMAIL_1]' })) +
      sse(block({ type: 'signature_delta', signature: 'abc' })) +
      sse({ type: 'message_delta', delta: { stop_reason: 'end_turn' } }) +
      sse({ type: 'message_stop' });
    expect(filter.push(untouched)).toBe(untouched);
    expect(filter.count()).toBe(0);
  });
});
