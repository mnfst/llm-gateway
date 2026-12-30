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
/** A link of the router, as a plain anchor: the pages are rendered without a router. */
export const routerMock = () => ({
  A: (props: {
    href: string;
    class?: string;
    title?: string;
    onClick?: () => void;
    children?: unknown;
  }) => (
    <a
      href={props.href}
      class={props.class}
      title={props.title}
      onClick={(event) => {
        event.preventDefault();
        props.onClick?.();
      }}
    >
      {props.children as never}
    </a>
  ),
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
  used_by: [],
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

export const vercel = connection({
  id: 'd-vercel',
  provider: 'vercel_ai_gateway',
  name: 'Decisions',
  settings: { model: 'typesafe-ai/jev' },
  has_api_key: true,
});

export type MarketPage = 'guardrails' | 'decision-models';

/** Imported here, once the mocks of the test file are in place. */
export async function mountPage(page: MarketPage = 'guardrails') {
  const { default: Page } =
    page === 'guardrails'
      ? await import('../../src/pages/Guardrails')
      : await import('../../src/pages/DecisionModels');
  return render(() => <Page />);
}

/** The rows drawn while the connections are read. */
export const loading = () => screen.queryByRole('status', { name: 'Loading connections' });

/** The page once its list has loaded. */
export async function renderPage(
  list: GuardrailConnection[] = [],
  page: MarketPage = 'guardrails',
) {
  mocks.list.mockResolvedValue(list);
  const view = await mountPage(page);
  await waitFor(() => expect(loading()).toBeNull());
  return view;
}

/** The cards of the catalogue, in the order of the page. */
export const cards = () => [...document.querySelectorAll('.guardrail-card')] as HTMLElement[];
export const card = (name: string) =>
  cards().find((item) => item.querySelector('h3')!.textContent === name)!;
