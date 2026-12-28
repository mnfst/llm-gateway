import { toResponsesRequest } from '../chatgpt-adapter';

describe('ChatGPT Adapter – toResponsesRequest', () => {
  it('converts string content to input_text parts and sets default instructions', () => {
    const body = {
      messages: [{ role: 'user', content: 'Hello world' }],
    };
    const result = toResponsesRequest(body, 'gpt-5');

    expect(result.model).toBe('gpt-5');
    expect(result.input).toEqual([
      { role: 'user', content: [{ type: 'input_text', text: 'Hello world' }] },
    ]);
    expect(result.stream).toBe(true);
    expect(result.store).toBe(false);
    expect(result.instructions).toBe('You are a helpful assistant.');
  });

  it('honors an explicit non-streaming upstream option', () => {
    const body = {
      messages: [{ role: 'user', content: 'Hello world' }],
    };

    const result = toResponsesRequest(body, 'gpt-5', { stream: false });

    expect(result.stream).toBe(false);
  });

  it('remaps content to "output_text" for assistant messages', () => {
    const body = {
      messages: [
        { role: 'user', content: 'Hi' },
        { role: 'assistant', content: 'Hello there!' },
      ],
    };
    const result = toResponsesRequest(body, 'gpt-5');
    const input = result.input as { role: string; content: { type: string; text: string }[] }[];

    expect(input[0].content[0].type).toBe('input_text');
    expect(input[1].content[0].type).toBe('output_text');
    expect(input[1].content[0].text).toBe('Hello there!');
  });

  it('converts Chat Completions image_url parts to Responses input_image parts', () => {
    const body = {
      messages: [
        {
          role: 'user',
          content: [
            { type: 'text', text: 'Describe this' },
            { type: 'image_url', image_url: { url: 'http://example.com/img.png' } },
          ],
        },
      ],
    };
    const result = toResponsesRequest(body, 'gpt-5');
    const input = result.input as { content: Record<string, unknown>[] }[];

    expect(input[0].content[0].type).toBe('input_text');
    expect(input[0].content[1]).toEqual({
      type: 'input_image',
      image_url: 'http://example.com/img.png',
    });
  });

  it('handles missing messages gracefully', () => {
    const result = toResponsesRequest({}, 'gpt-5');

    expect(result.input).toEqual([]);
    expect(result.instructions).toBe('You are a helpful assistant.');
  });

  describe('prompt_cache_key forwarding', () => {
    const body = {
      messages: [{ role: 'user', content: 'Hi' }],
      prompt_cache_key: 'conv-1',
    };

    it('forwards prompt_cache_key when opted in', () => {
      const result = toResponsesRequest(body, 'gpt-5', { forwardPromptCacheKey: true });

      expect(result.prompt_cache_key).toBe('conv-1');
    });

    it('drops prompt_cache_key by default', () => {
      const result = toResponsesRequest(body, 'gpt-5');

      expect(result).not.toHaveProperty('prompt_cache_key');
    });

    it.each([[undefined], [''], [42]])(
      'ignores a %p prompt_cache_key even when opted in',
      (key) => {
        const result = toResponsesRequest(
          { messages: body.messages, prompt_cache_key: key },
          'gpt-5',
          { forwardPromptCacheKey: true },
        );

        expect(result).not.toHaveProperty('prompt_cache_key');
      },
    );
  });
});
