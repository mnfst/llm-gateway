/**
 * Maps streamed Chat Completions tool call deltas to the call they belong to. Create one per
 * response: the returned function gives each delta the key of its call.
 *
 * `delta.tool_calls[].index` is the key by default, but some OpenAI-compatible providers do not
 * number their calls reliably, while still giving each call its own id:
 *
 * - Gemini's endpoint, for example, leaves the index out. A delta with a new id then starts the
 *   next call; anything else continues the latest call, so argument and name fragments merge.
 * - Ollama's gpt-oss parser, in some releases, sends every call with `index: 0`. A delta with a
 *   new id and a function name then starts another call, and later fragments sent with that
 *   index belong to it.
 */
export function createToolCallIndexResolver() {
  const keyByIndex = new Map<number, number>();
  const idByKey = new Map<number, string>();
  const displaced = new Set<number>();
  let latest: number | undefined;

  return (delta: { index?: unknown; id?: unknown; function?: unknown }): number => {
    const index = typeof delta.index === 'number' ? delta.index : undefined;
    const id = typeof delta.id === 'string' ? delta.id : '';
    const fn = delta.function as { name?: unknown } | null | undefined;
    const nextKey = () => Math.max(-1, ...idByKey.keys()) + 1;
    let key =
      index === undefined
        ? latest
        : (keyByIndex.get(index) ?? (displaced.has(index) ? nextKey() : index));
    const knownId = key === undefined ? undefined : idByKey.get(key);
    const startsNewCall =
      !!knownId && id !== '' && id !== knownId && (index === undefined || !!fn?.name);

    if (key === undefined) {
      key = nextKey();
      if (id !== '') displaced.add(key);
    } else if (startsNewCall) {
      key = nextKey();
      // The provider did not number this call, so an index equal to its key means another one.
      displaced.add(key);
    }
    if (index !== undefined) keyByIndex.set(index, key);
    idByKey.set(key, id && (!knownId || startsNewCall) ? id : (idByKey.get(key) ?? ''));
    latest = key;
    return key;
  };
}
