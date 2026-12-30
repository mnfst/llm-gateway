import { readRequestTexts, visitRequestTexts } from '../workflow-body-text';

type Json = Record<string, unknown>;

const read = (body: Json) =>
  readRequestTexts(body, 'responses').map(
    ({ role, message, text }) => `${role}@${message}:${text}`,
  );
const upper = (body: Json): Json => {
  visitRequestTexts(body, 'responses', (text) => text.toUpperCase());
  return body;
};

describe('responses body', () => {
  it('reads instructions and a plain string input', () => {
    expect(read({ instructions: 'rules', input: 'hello' })).toEqual([
      'system@-1:rules',
      'user@0:hello',
    ]);
  });

  it('reads messages, function calls and their outputs, and skips encrypted reasoning', () => {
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
    expect(read({ input })).toEqual([
      'user@0:plain',
      'assistant@1:answer',
      'assistant@3:a',
      'assistant@3:1',
      'tool@4:string output',
      'tool@5:part output',
    ]);
  });

  it('reads the readable summary of a reasoning item the caller sends back', () => {
    const input = [
      { type: 'reasoning', summary: [{ type: 'summary_text', text: 'thought' }, null, 'bare'] },
      { type: 'reasoning', summary: 'none' },
      { type: 'reasoning' },
    ];
    expect(read({ input })).toEqual(['assistant@0:thought']);
  });

  it('rewrites instructions, string inputs, parts and plain strings in the list', () => {
    expect(upper({ instructions: 'rules', input: 'hello', model: 'm' })).toEqual({
      instructions: 'RULES',
      input: 'HELLO',
      model: 'm',
    });
    const input = [{ role: 'user', content: [{ type: 'input_text', text: 'hi' }] }, 'bare', '', 3];
    expect(upper({ input })).toEqual({
      input: [{ role: 'user', content: [{ type: 'input_text', text: 'HI' }] }, 'BARE', '', 3],
    });
    expect(read({ input: ['one', '', 'two'] })).toEqual(['user@0:one', 'user@2:two']);
  });

  it('reads nothing when there is no input', () => {
    expect(read({ input: 12 })).toEqual([]);
    expect(read({})).toEqual([]);
  });

  it('visits custom tool calls, as plain text, and their outputs', () => {
    const input = [
      { type: 'custom_tool_call', name: 'patch', input: '{"a":"b"}' },
      { type: 'custom_tool_call_output', output: 'done' },
      { type: 'custom_tool_call_output', output: [{ type: 'input_text', text: 'part' }] },
    ];
    expect(read({ input })).toEqual(['assistant@0:{"a":"b"}', 'tool@1:done', 'tool@2:part']);
  });

  // Good test: an item of a type added since must not pass unread, or a guardrail would miss
  // what a built-in tool was asked and what it found.
  it('reads an item of a type it does not name, as what a tool said', () => {
    const input = [
      { type: 'mcp_call', arguments: '{"to":"jane"}', output: 'sent', text: 'note' },
      { type: 'web_search_call', action: { type: 'search', query: 'who' }, queries: ['q1'] },
      { type: 'file_search_call', results: [{ text: 'found' }], input: { path: 'a' } },
      { type: 'shell_call', input: ['ls'], content: [{ type: 'output_text', text: 'out' }] },
      { type: 'apply_patch_call', input: 'raw patch' },
      { type: 'computer_call_output', output: [{ type: 'input_image', text: 'unread' }] },
    ];
    expect(read({ input })).toEqual([
      'tool@0:to',
      'tool@0:jane',
      'tool@0:sent',
      'tool@0:note',
      'tool@1:search',
      'tool@1:who',
      'tool@1:type',
      'tool@1:query',
      'tool@1:q1',
      'tool@2:a',
      'tool@2:path',
      'tool@2:found',
      'tool@2:text',
      'tool@3:ls',
      'tool@3:out',
      'tool@4:raw patch',
    ]);
  });

  it('leaves a reference to an item alone', () => {
    expect(read({ input: [{ type: 'item_reference', id: 'msg_1', text: 'x' }] })).toEqual([]);
  });
});
