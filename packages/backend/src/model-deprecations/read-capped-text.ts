/**
 * Read a response body as text, refusing anything larger than `maxBytes`.
 * The declared length is checked first; the stream is then counted as it
 * arrives, so a chunked or mislabelled response is cut off at the cap instead
 * of being buffered whole.
 */
export async function readCappedText(response: Response, maxBytes: number): Promise<string> {
  const tooLarge = new Error(`the response is larger than ${maxBytes} bytes`);
  if (Number(response.headers.get('content-length')) > maxBytes) throw tooLarge;
  if (!response.body) return '';

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let received = 0;
  let text = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    received += value.byteLength;
    if (received > maxBytes) {
      await reader.cancel();
      throw tooLarge;
    }
    text += decoder.decode(value, { stream: true });
  }
  return text + decoder.decode();
}
