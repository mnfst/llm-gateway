const isHighSurrogate = (code: number): boolean => code >= 0xd800 && code <= 0xdbff;

/** Where a part of `size` characters that starts at `from` ends, without cutting an emoji in two. */
function partEnd(text: string, from: number, size: number): number {
  const end = Math.min(from + size, text.length);
  const splitsPair = end < text.length && isHighSurrogate(text.charCodeAt(end - 1));
  return splitsPair && end - 1 > from ? end - 1 : end;
}

/** The start of a text, `max` characters at most. */
export function cutText(text: string, max: number): string {
  return text.slice(0, partEnd(text, 0, max));
}

/** A text in parts of `size` characters at most, in order. */
export function splitText(text: string, size: number): string[] {
  const parts: string[] = [];
  for (let from = 0; from < text.length;) {
    const end = partEnd(text, from, size);
    parts.push(text.slice(from, end));
    from = end;
  }
  return parts;
}
