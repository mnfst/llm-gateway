import { createSignal } from 'solid-js';
import type { AuthType } from './api.js';

/** What the pickers write once a model is picked. */
interface PickerWrites {
  setModel: (
    slot: string,
    model: string,
    provider: string,
    authType?: AuthType,
    keyLabel?: string,
  ) => Promise<unknown>;
  addFallback: (
    slot: string,
    model: string,
    provider: string,
    authType?: AuthType,
    keyLabel?: string,
    replaceIndex?: number,
  ) => Promise<unknown>;
}

/**
 * The model pickers opened over the canvas: which route they change, and
 * whether they only offer models that can stream. Picking a model writes it at
 * once.
 */
export function createRoutePickers(writes: PickerWrites) {
  const [modelSlot, setModelSlot] = createSignal<string | null>(null);
  const [fallbackSlot, setFallbackSlot] = createSignal<string | null>(null);
  const [streamOnly, setStreamOnly] = createSignal(false);
  const [replaced, setReplaced] = createSignal<number | undefined>();
  const closeModel = () => setModelSlot(null);
  // The picker closes itself before it hands over the pick, so closing keeps
  // the replaced fallback: opening sets it again.
  const closeFallback = () => setFallbackSlot(null);
  return {
    modelSlot,
    fallbackSlot,
    streamOnly,
    /** True while a picker is open: the settings drawer leaves Escape to it. */
    open: () => modelSlot() !== null || fallbackSlot() !== null,
    /** `forStream`: the picker replaces a model that cannot stream. */
    openModel(slot: string, forStream = false) {
      setStreamOnly(forStream);
      setModelSlot(slot);
    },
    /** `replaceIndex`: the fallback the pick takes the place of, when it cannot stream. */
    openFallback(slot: string, replaceIndex?: number) {
      setStreamOnly(replaceIndex !== undefined);
      setReplaced(replaceIndex);
      setFallbackSlot(slot);
    },
    closeModel,
    closeFallback,
    pickModel(slot: string, model: string, provider: string, authType?: AuthType, key?: string) {
      closeModel();
      return writes.setModel(slot, model, provider, authType, key);
    },
    pickFallback(slot: string, model: string, provider: string, authType?: AuthType, key?: string) {
      const replaceIndex = replaced();
      closeFallback();
      setReplaced(undefined);
      return writes.addFallback(slot, model, provider, authType, key, replaceIndex);
    },
  };
}

export type RoutePickers = ReturnType<typeof createRoutePickers>;
