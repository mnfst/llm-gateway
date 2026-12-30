import { countRequestFiles } from '../workflow-body-files';

const image = { type: 'image_url', image_url: { url: 'https://x/a.png' } };
const text = (value: string) => ({ type: 'text', text: value });

describe('countRequestFiles', () => {
  it('finds none in a request of text only, or without messages', () => {
    const messages = [
      { role: 'user', content: 'hi' },
      { role: 'user', content: [text('hi')] },
    ];
    expect(countRequestFiles({ messages }, 'chat_completions')).toBe(0);
    expect(countRequestFiles({}, 'chat_completions')).toBe(0);
    expect(countRequestFiles({ messages: 'hi' }, 'messages')).toBe(0);
    expect(countRequestFiles({ input: 'hi' }, 'responses')).toBe(0);
  });

  // Good test: what a guardrail is not shown is counted, whatever the API names it.
  it.each([
    'image',
    'image_url',
    'input_image',
    'input_audio',
    'audio',
    'video',
    'video_url',
    'input_video',
    'file',
    'input_file',
    'container_upload',
  ])('counts a part of type %s', (type) => {
    const messages = [{ role: 'user', content: [text('look'), { type, data: 'AAAA' }] }];
    expect(countRequestFiles({ messages }, 'chat_completions')).toBe(1);
  });

  it('counts every file of a conversation, and one file once whatever it holds', () => {
    const nested = { type: 'file', file: { file_data: 'AAAA', parts: [image] } };
    const messages = [
      { role: 'user', content: [image, text('first')] },
      { role: 'assistant', content: 'ok' },
      { role: 'user', content: [nested, image] },
    ];
    expect(countRequestFiles({ messages }, 'chat_completions')).toBe(3);
  });

  it('leaves out the messages before the one it is told to start from', () => {
    const messages = [
      { role: 'user', content: [image] },
      { role: 'assistant', content: 'ok' },
      { role: 'user', content: [image, image] },
    ];
    expect(countRequestFiles({ messages }, 'chat_completions', 2)).toBe(2);
    expect(countRequestFiles({ messages }, 'chat_completions', 3)).toBe(0);
    expect(countRequestFiles({ messages }, 'chat_completions', -4)).toBe(3);
  });

  it('reads the items of a Responses request, and the files a tool gave back', () => {
    const input = [
      { role: 'user', content: [{ type: 'input_text', text: 'hi' }, { type: 'input_image' }] },
      { type: 'function_call_output', output: [{ type: 'input_file', file_id: 'f1' }] },
    ];
    expect(countRequestFiles({ input }, 'responses')).toBe(2);
    expect(countRequestFiles({ input, messages: [] }, 'chat_completions')).toBe(0);
  });

  // Good test: Anthropic gives a document as text (read like any text) or as a file (not read).
  it('counts an Anthropic document given as a file or a link, not one given as text', () => {
    const document = (source: unknown) => ({ type: 'document', source });
    const content = [
      document({ type: 'base64', media_type: 'application/pdf', data: 'AAAA' }),
      document({ type: 'url', url: 'https://x/a.pdf' }),
      document({ type: 'file', file_id: 'f1' }),
      document({ type: 'text', media_type: 'text/plain', data: 'plain' }),
      document({ type: 'content', content: [text('quoted')] }),
      document('not a source'),
    ];
    expect(countRequestFiles({ messages: [{ role: 'user', content }] }, 'messages')).toBe(3);
  });

  it('counts the image inside a document given as content', () => {
    const content = [{ type: 'document', source: { type: 'content', content: [image] } }];
    expect(countRequestFiles({ messages: [{ role: 'user', content }] }, 'messages')).toBe(1);
  });

  // Good test: a crafted body nested without end cannot stall the walk.
  it('stops looking far below what a real message holds', () => {
    let deep: unknown = image;
    for (let level = 0; level < 20; level++) deep = [deep];
    expect(countRequestFiles({ messages: [deep] }, 'chat_completions')).toBe(0);
    let shallow: unknown = image;
    for (let level = 0; level < 10; level++) shallow = { content: shallow };
    expect(countRequestFiles({ messages: [shallow] }, 'chat_completions')).toBe(1);
  });
});
