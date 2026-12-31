import { createSignal } from 'solid-js';

export type ToastType = 'error' | 'success' | 'warning';

export interface ToastAction {
  label: string;
  run: () => void;
}

export interface Toast {
  id: number;
  type: ToastType;
  message: string;
  duration: number;
  /** What to do about it, such as Undo. */
  actions: ToastAction[];
}

const DEFAULT_DURATIONS: Record<ToastType, number> = {
  error: 6000,
  success: 4000,
  warning: 5000,
};

/** Time to read the message and to act on it. */
const ACTION_DURATION = 10000;

let nextId = 0;

const [toasts, setToasts] = createSignal<Toast[]>([]);

export { toasts };

export function addToast(
  type: ToastType,
  message: string,
  duration?: number,
  ...actions: ToastAction[]
) {
  const acts = actions.length > 0;
  // A toast already on screen is not stacked again: ten clicks on a button
  // that fails show its message once.
  const shown = toasts().find((t) => t.type === type && t.message === message);
  if (shown && !acts) return shown.id;
  // Its action undoes the last change, not the one before.
  if (shown) dismissToast(shown.id);
  const id = nextId++;
  const ms = duration ?? (acts ? ACTION_DURATION : DEFAULT_DURATIONS[type]);
  setToasts((prev) => [...prev, { id, type, message, duration: ms, actions }]);
  return id;
}

export function dismissToast(id: number) {
  setToasts((prev) => prev.filter((t) => t.id !== id));
}

export const toast = {
  error: (message: string, duration?: number) => addToast('error', message, duration),
  success: (message: string, duration?: number, ...actions: ToastAction[]) =>
    addToast('success', message, duration, ...actions),
  warning: (message: string, duration?: number) => addToast('warning', message, duration),
};
