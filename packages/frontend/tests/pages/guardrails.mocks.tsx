import { expect, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@solidjs/testing-library';
import type { GuardrailConnection } from 'manifest-shared';

/** Shared state of the Guardrails page tests' mocks (see the vi.mock calls in each file). */
export const mocks = {
  list: vi.fn(),
  create: vi.fn(),
  update: vi.fn(),
  remove: vi.fn(),
  test: vi.fn(),
  toastSuccess: vi.fn(),
};

export const metaMock = () => ({
  Title: (props: { children?: unknown }) => <title>{String(props.children ?? '')}</title>,
  Meta: () => null,
});
export const apiMock = () => ({
  listGuardrails: (...args: unknown[]) => mocks.list(...args),
  createGuardrail: (...args: unknown[]) => mocks.create(...args),
  updateGuardrail: (...args: unknown[]) => mocks.update(...args),
  deleteGuardrail: (...args: unknown[]) => mocks.remove(...args),
  testGuardrail: (...args: unknown[]) => mocks.test(...args),
});
export const toastMock = () => ({
  toast: { success: (message: string) => mocks.toastSuccess(message), error: vi.fn() },
});

export function resetMocks() {
  vi.clearAllMocks();
  mocks.list.mockResolvedValue([]);
}

export const connection = (over: Partial<GuardrailConnection> = {}): GuardrailConnection => ({
  id: 'g-presidio',
  provider: 'presidio',
  name: 'Personal data',
  settings: { baseUrl: 'http://presidio:5002', language: 'fr', scoreThreshold: '0.7' },
  has_api_key: false,
  created_at: '2026-12-28T00:00:00.000Z',
  updated_at: '2026-12-28T00:00:00.000Z',
  ...over,
});

export const lakera = connection({
  id: 'g-lakera',
  provider: 'lakera_guard',
  name: 'Injection shield',
  settings: { projectId: '', region: 'eu' },
  has_api_key: true,
});

// The dialogs are rendered in a portal: they are looked up in the document.
export const dialog = () => document.querySelector('[role="dialog"]') as HTMLElement | null;
export const inDialog = () => within(dialog()!);
export const field = (id: string) => document.getElementById(id) as HTMLInputElement | null;
export const type = (id: string, value: string) =>
  fireEvent.input(field(id)!, { target: { value } });
export const submit = () => fireEvent.submit(dialog()!.querySelector('form')!);

/** Imported here, once the mocks of the test file are in place. */
export async function mountPage() {
  const { default: Guardrails } = await import('../../src/pages/Guardrails');
  return render(() => <Guardrails />);
}

/** The page once its list has loaded. */
export async function renderPage(list: GuardrailConnection[] = []) {
  mocks.list.mockResolvedValue(list);
  const view = await mountPage();
  await waitFor(() => expect(screen.queryByText('Loading...')).toBeNull());
  return view;
}
