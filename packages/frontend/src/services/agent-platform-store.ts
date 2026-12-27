import { createSignal } from 'solid-js';
import { keyIcon } from './key-icon.js';

const [platform, setPlatformSignal] = createSignal<string | null>(null);
const [category, setCategorySignal] = createSignal<string | null>(null);
// True once the viewed key is found, so a key without a platform shows the generic
// key icon instead of nothing, without flashing it while the key still loads.
const [resolved, setResolvedSignal] = createSignal(false);

export function setAgentResolved(value: boolean): void {
  setResolvedSignal(value);
}

export function agentPlatform(): string | null {
  return platform();
}

export function setAgentPlatform(value: string | null, cat?: string | null): void {
  setPlatformSignal(value);
  if (cat !== undefined) setCategorySignal(cat);
}

export function agentCategory(): string | null {
  return category();
}

export function agentPlatformIcon(): string | undefined {
  return resolved() ? keyIcon(platform(), category()) : undefined;
}
