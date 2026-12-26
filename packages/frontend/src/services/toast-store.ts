import { createSignal } from 'solid-js';

export type ToastType = 'error' | 'success' | 'warning';

export interface Toast {
  id: number;
  type: ToastType;
  message: string;
  duration: number;
}

const DEFAULT_DURATIONS: Record<ToastType, number> = {
  error: 6000,
  success: 4000,
  warning: 5000,
};

let nextId = 0;

const [toasts, setToasts] = createSignal<Toast[]>([]);

export { toasts };

export function addToast(type: ToastType, message: string, duration?: number) {
  // A toast already on screen is not stacked again: ten clicks on a button
  // that fails show its message once.
  const shown = toasts().find((t) => t.type === type && t.message === message);
  if (shown) return shown.id;
  const id = nextId++;
  const ms = duration ?? DEFAULT_DURATIONS[type];
  setToasts((prev) => [...prev, { id, type, message, duration: ms }]);
  return id;
}

export function dismissToast(id: number) {
  setToasts((prev) => prev.filter((t) => t.id !== id));
}

export const toast = {
  error: (message: string, duration?: number) => addToast('error', message, duration),
  success: (message: string, duration?: number) => addToast('success', message, duration),
  warning: (message: string, duration?: number) => addToast('warning', message, duration),
};
