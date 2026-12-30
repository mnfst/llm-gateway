import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, within } from '@solidjs/testing-library';
import type { GuardrailConnection } from 'manifest-shared';
import {
  connection,
  dialog,
  inDialog,
  lakera,
  mocks,
  renderPage,
  resetMocks,
  vercel,
} from './guardrails.mocks';

vi.mock('@solidjs/meta', async () => (await import('./guardrails.mocks')).metaMock());
vi.mock('@solidjs/router', async () => (await import('./guardrails.mocks')).routerMock());
vi.mock('../../src/services/api/guardrails.js', async () =>
  (await import('./guardrails.mocks')).apiMock(),
);
vi.mock('../../src/services/toast-store.js', async () =>
  (await import('./guardrails.mocks')).toastMock(),
);

beforeEach(resetMocks);

const rows = () => within(screen.getByRole('table')).getAllByRole('row').slice(1);
const cell = (row: HTMLElement, label: string) =>
  row.querySelector(`td[data-label="${label}"]`) as HTMLElement;
const keyLinks = (root: HTMLElement) =>
  within(root)
    .getAllByRole('link')
    .map((link) => [link.textContent, link.getAttribute('href')]);

describe('Guardrails page: the keys that use a connection', () => {
  it('links each key to its Workflow tab, and says when no key uses the connection', async () => {
    await renderPage([connection({ used_by: ['support', 'team a/b'] }), lakera]);
    const [used, unused] = rows();
    expect(keyLinks(cell(used!, 'Used by'))).toEqual([
      ['support', '/keys/support/workflow'],
      ['team a/b', '/keys/team%20a%2Fb/workflow'],
    ]);
    expect(
      within(used!).getByRole('list', { name: 'Keys that use this connection' }),
    ).toBeDefined();
    expect(cell(unused!, 'Used by').textContent).toBe('Not used');
    expect(within(unused!).queryByRole('link')).toBeNull();
  });

  it('names the first keys of a long list and counts the others', async () => {
    const keys = ['one', 'two', 'three', 'four', 'five'];
    await renderPage([connection({ used_by: keys })]);
    const used = cell(rows()[0]!, 'Used by');
    expect(keyLinks(used).map(([name]) => name)).toEqual(['one', 'two', 'three']);
    const more = within(used).getByText('and 2 more');
    expect(more.getAttribute('title')).toBe('four, five');
  });

  it('lists no key for a server that does not say which keys use a connection', async () => {
    const old = { ...connection(), used_by: undefined } as unknown as GuardrailConnection;
    await renderPage([old]);
    expect(cell(rows()[0]!, 'Used by').textContent).toBe('Not used');
    fireEvent.click(screen.getByRole('button', { name: 'Remove Personal data' }));
    expect(inDialog().getByRole('button', { name: 'Remove' })).toBeDefined();
  });

  it('labels every cell for the narrow layout, where the headings are out of sight', async () => {
    await renderPage([connection()]);
    const labels = [...rows()[0]!.querySelectorAll('td')].map((td) => td.dataset.label ?? null);
    expect(labels).toEqual([null, 'Guardrail', 'Category', 'Status', 'Used by', null]);
    await renderPage([vercel], 'decision-models');
    const decision = within(screen.getAllByRole('table')[1]!).getAllByRole('row')[1]!;
    expect([...decision.querySelectorAll('td')].map((td) => td.dataset.label ?? null)).toEqual([
      null,
      'Provider',
      'Model',
      'Status',
      'Used by',
      null,
    ]);
  });
});

describe('Guardrails page: status of a connection', () => {
  it('says when a service that needs a key has none', async () => {
    await renderPage([
      connection(),
      lakera,
      { ...lakera, id: 'g-keyless', name: 'No key', has_api_key: false },
      connection({ id: 'g-open', provider: 'llama_guard', name: 'Open model' }),
    ]);
    const statuses = rows().map((row) => cell(row, 'Status').textContent);
    // Presidio takes no key, an open model may run without one.
    expect(statuses).toEqual(['Active', 'Active', 'Key missing', 'Active']);
    expect(cell(rows()[2]!, 'Status').firstElementChild!.className).toBe(
      'guardrail-status guardrail-status--key_missing',
    );
  });
});

describe('Guardrails page: removing a connection in use', () => {
  const open = async (keys: string[]) => {
    await renderPage([connection({ used_by: keys }), lakera]);
    fireEvent.click(screen.getByRole('button', { name: 'Remove Personal data' }));
  };

  it('names the key, links to its workflow and offers no Remove', async () => {
    await open(['support']);
    expect(inDialog().getByRole('heading', { name: 'This guardrail is in use' })).toBeDefined();
    expect(
      inDialog().getByText(
        'Personal data cannot be removed while a workflow uses it. Take its step out of the workflow of this key, then remove it.',
      ),
    ).toBeDefined();
    expect(keyLinks(dialog()!)).toEqual([['support', '/keys/support/workflow']]);
    expect(inDialog().queryByRole('button', { name: 'Remove' })).toBeNull();
    expect(inDialog().queryByRole('button', { name: 'Cancel' })).toBeNull();
    fireEvent.click(inDialog().getByRole('button', { name: 'Close' }));
    expect(dialog()).toBeNull();
    expect(mocks.remove).not.toHaveBeenCalled();
  });

  it('names every key, and closes when a link is followed', async () => {
    const keys = ['one', 'two', 'three', 'four'];
    await open(keys);
    expect(inDialog().getByText(/of each of these keys, then remove it\.$/)).toBeDefined();
    expect(keyLinks(dialog()!).map(([name]) => name)).toEqual(keys);
    expect(inDialog().queryByText(/more$/)).toBeNull();
    fireEvent.click(inDialog().getByRole('link', { name: 'three' }));
    expect(dialog()).toBeNull();
  });

  it('says "decision model" on the Decision models page', async () => {
    await renderPage([{ ...vercel, used_by: ['support'] }], 'decision-models');
    fireEvent.click(screen.getByRole('button', { name: 'Remove Decisions' }));
    expect(
      inDialog().getByRole('heading', { name: 'This decision model is in use' }),
    ).toBeDefined();
  });
});
