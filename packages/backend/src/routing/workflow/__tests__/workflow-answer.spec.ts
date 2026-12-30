import type { ProxyApiMode } from '../../proxy/proxy-types';
import { readAnswerText } from '../workflow-answer';

type Json = Record<string, unknown>;

const MODES: ProxyApiMode[] = ['chat_completions', 'messages', 'responses'];

describe('readAnswerText', () => {
  it.each(MODES)('reads nothing from what is not an answer (%s)', (mode) => {
    for (const value of [null, undefined, 'text', 3, [], {}, { choices: 'x', content: 3 }]) {
      expect(readAnswerText(value, mode)).toBe('');
    }
  });

  describe('chat completions', () => {
    const answer = (message: unknown, more: Json = {}) => ({ choices: [{ message, ...more }] });

    it('reads the text, and what the model asks its tools as names and values', () => {
      const tool_calls = [
        { id: 'c1', type: 'function', function: { name: 'a', arguments: '{"city":"Paris"}' } },
        { id: 'c2', type: 'function', function: { name: 'b', arguments: '{"n":1}' } },
        { id: 'c3', type: 'custom', custom: { name: 'patch', input: 'raw input' } },
      ];
      const message = { role: 'assistant', content: 'Hello', tool_calls };
      expect(readAnswerText(answer(message), 'chat_completions')).toBe(
        'Hello\ncity\nParis\nn\n1\nraw input',
      );
    });

    // Good test: a guardrail placed after the model must see everything the caller is given to
    // read, not only the content.
    it('reads the reasoning, a refusal and what a spoken answer says', () => {
      const content = [
        { type: 'text', text: 'One' },
        { type: 'image_url', image_url: { url: 'x' }, text: 'not this' },
        { type: 'text', text: 'Two' },
      ];
      const message = {
        content,
        reasoning_content: 'thinking',
        reasoning: 'more',
        refusal: 'I will not',
        audio: { id: 'a1', data: 'AAAA', transcript: 'spoken' },
      };
      expect(readAnswerText(answer(message), 'chat_completions')).toBe(
        'One\nTwo\nthinking\nmore\nI will not\nspoken',
      );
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
      const parts = [3, { type: 'text', text: 3 }, { type: 'text', text: '' }];
      expect(readAnswerText(answer({ content: parts }), 'chat_completions')).toBe('');
    });
  });

  describe('messages', () => {
    it('reads the thinking, the text blocks and the input of the tool calls', () => {
      const content = [
        { type: 'thinking', thinking: 'hm', signature: 's' },
        { type: 'text', text: 'Hello' },
        { type: 'tool_use', id: 't1', name: 'a', input: { city: 'Paris' } },
        { type: 'redacted_thinking', data: 'x' },
        { type: 'text', text: 'Bye' },
      ];
      expect(readAnswerText({ content }, 'messages')).toBe('hm\nHello\nParis\ncity\nBye');
    });

    it('reads what a built-in tool found', () => {
      const found = [{ type: 'web_search_result', title: 'Page', url: 'https://x.test' }];
      const content = [{ type: 'web_search_tool_result', tool_use_id: 's1', content: found }];
      expect(readAnswerText({ content }, 'messages')).toBe('Page');
    });

    it('skips what it does not expect', () => {
      const content = [
        3,
        { type: 'text', text: 3 },
        { type: 'thinking', thinking: 3 },
        { type: 'tool_use' },
        { type: 'tool_use', input: { big: BigInt(1), flag: true } },
      ];
      expect(readAnswerText({ content }, 'messages')).toBe('big\nflag');
      expect(readAnswerText({ content: 'text' }, 'messages')).toBe('text');
    });
  });

  describe('responses', () => {
    it('reads the reasoning, the output text, a refusal and the arguments of the calls', () => {
      const output = [
        { type: 'reasoning', summary: [{ type: 'summary_text', text: 'hm' }] },
        {
          type: 'message',
          content: [
            { type: 'output_text', text: 'Hello' },
            { type: 'refusal', refusal: 'no' },
            { type: 'output_text', text: 'Bye' },
          ],
        },
        { type: 'function_call', name: 'a', arguments: '{"city":"Paris"}' },
        { type: 'custom_tool_call', name: 'patch', input: 'raw input' },
        {
          type: 'reasoning',
          encrypted_content: 'zz',
          content: [{ type: 'reasoning_text', text: 'why' }],
        },
      ];
      expect(readAnswerText({ output }, 'responses')).toBe(
        'hm\nwhy\nHello\nno\nBye\ncity\nParis\nraw input',
      );
    });

    it('reads what a built-in tool was asked and what it found', () => {
      const output = [
        { type: 'web_search_call', action: { query: 'who is jane' } },
        { type: 'mcp_call', arguments: '{"to":"jane"}', output: 'sent' },
      ];
      expect(readAnswerText({ output }, 'responses')).toBe('who is jane\nquery\nto\njane\nsent');
    });

    it('skips what it does not expect', () => {
      const output = [
        'x',
        { type: 'message', content: 7 },
        { type: 'message', content: [3, { type: 'output_text', text: 3 }] },
        { type: 'function_call', arguments: { a: 1 } },
        { type: 'reasoning', summary: 'x', content: [3, { text: 3 }] },
        { type: 'item_reference', id: 'm1', text: 'x' },
      ];
      expect(readAnswerText({ output }, 'responses')).toBe('');
    });
  });
});
