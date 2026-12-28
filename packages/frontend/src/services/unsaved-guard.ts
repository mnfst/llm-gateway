import { useBeforeLeave } from '@solidjs/router';
import { createSignal, onCleanup } from 'solid-js';

export interface UnsavedGuardOptions {
  dirty: () => boolean;
  /** Saves the draft. False when it could not: the person stays on it. */
  save: () => Promise<boolean>;
  discard: () => void;
  /** A draft with something left to fix can be dropped, not saved. */
  canSave?: () => boolean;
  /** Whether an address still shows the draft. Going there asks nothing. */
  keeps?: (to: string) => boolean;
}

export interface UnsavedGuard {
  asking: () => boolean;
  canSave: () => boolean;
  save: () => Promise<void>;
  discard: () => void;
  stay: () => void;
}

/**
 * Asks before a draft is lost, whatever the way out: the close button, Escape,
 * the browser's back button, a link, or closing the tab. It relies on what the
 * page shows being in its address, so every way out is a navigation.
 */
export function createUnsavedGuard(options: UnsavedGuardOptions): UnsavedGuard {
  const [leave, setLeave] = createSignal<(() => void) | null>(null);
  const canSave = () => options.canSave?.() ?? true;

  useBeforeLeave((event) => {
    if (!options.dirty()) return;
    if (typeof event.to === 'string' && options.keeps?.(event.to)) return;
    event.preventDefault();
    setLeave(() => () => event.retry(true));
  });

  // The browser shows its own question when the tab closes.
  const onUnload = (event: BeforeUnloadEvent) => {
    if (options.dirty()) event.preventDefault();
  };
  window.addEventListener('beforeunload', onUnload);
  onCleanup(() => window.removeEventListener('beforeunload', onUnload));

  const go = () => {
    const proceed = leave();
    setLeave(null);
    proceed?.();
  };

  return {
    asking: () => leave() !== null,
    canSave,
    save: async () => {
      if (await options.save()) go();
      else setLeave(null);
    },
    discard: () => {
      options.discard();
      go();
    },
    stay: () => setLeave(null),
  };
}
