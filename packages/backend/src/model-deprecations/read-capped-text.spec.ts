import { readCappedText } from './read-capped-text';

function chunked(chunks: string[]): Response {
  const encoder = new TextEncoder();
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(encoder.encode(chunk));
      controller.close();
    },
  });
  return new Response(body);
}

describe('readCappedText', () => {
  it('returns the body when it fits', async () => {
    await expect(readCappedText(new Response('{"ok":true}'), 100)).resolves.toBe('{"ok":true}');
  });

  it('joins chunks, including a character split across two of them', async () => {
    const bytes = new TextEncoder().encode('café');
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(bytes.slice(0, 4));
        controller.enqueue(bytes.slice(4));
        controller.close();
      },
    });

    await expect(readCappedText(new Response(body), 100)).resolves.toBe('café');
  });

  it('returns an empty string for a response without a body', async () => {
    await expect(readCappedText(new Response(null), 100)).resolves.toBe('');
  });

  it('refuses a response that declares more than the cap', async () => {
    const response = new Response('x', { headers: { 'content-length': '101' } });

    await expect(readCappedText(response, 100)).rejects.toThrow(
      'the response is larger than 100 bytes',
    );
  });

  it('stops reading a stream that grows past the cap', async () => {
    const response = chunked(['a'.repeat(60), 'b'.repeat(60), 'c'.repeat(60)]);

    await expect(readCappedText(response, 100)).rejects.toThrow(
      'the response is larger than 100 bytes',
    );
  });
});
