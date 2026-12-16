import { createEffect, createSignal, on, type Accessor } from 'solid-js';
import { badRequestMessage } from './api/core.js';

export interface TagFilterGuard {
  /** The sentence the page shows instead of its data, or null. */
  problem: Accessor<string | null>;
  /**
   * The two arguments of createResource: the source stays false, so no call
   * goes out, while the URL filter is invalid, and the fetcher's 400 answer
   * becomes `problem`.
   */
  args<S, T>(
    source: () => S | false | null | undefined,
    fetcher: (source: S) => Promise<T>,
  ): [() => S | false | null | undefined, (source: S) => Promise<T | undefined>];
  /** A resource fetcher whose 400 answer becomes `problem` instead of an endless skeleton. */
  fetcher<S, T>(fetcher: (source: S) => Promise<T>): (source: S) => Promise<T | undefined>;
}

/**
 * LEAD-D15: an invalid tag filter in the URL makes no analytics or messages
 * call, and a 400 from one shows its sentence. `scope` is what the calls
 * depend on (range, filters): a new scope clears the last 400.
 */
export function createTagFilterGuard(
  urlError: Accessor<string | null>,
  scope: Accessor<unknown>,
): TagFilterGuard {
  const [badRequest, setBadRequest] = createSignal<string | null>(null);
  createEffect(on(scope, () => setBadRequest(null), { defer: true }));
  const fetcher =
    <S, T>(fetch: (source: S) => Promise<T>) =>
    async (source: S): Promise<T | undefined> => {
      const requested = scope();
      try {
        return await fetch(source);
      } catch (error) {
        const message = badRequestMessage(error);
        if (message === null) throw error;
        // A 400 for a range or filter the page has since left is not its problem.
        if (scope() === requested) setBadRequest(message);
        return undefined;
      }
    };
  return {
    problem: () => urlError() ?? badRequest(),
    args: (source, fetch) => [() => (urlError() === null ? source() : false), fetcher(fetch)],
    fetcher,
  };
}
