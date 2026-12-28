import { fireEvent, render, screen, waitFor } from '@solidjs/testing-library';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ erase: vi.fn(), success: vi.fn(), refresh: vi.fn() }));
vi.mock('../../src/services/api/store.js', () => ({ eraseConnectionHistory: mocks.erase }));
vi.mock('../../src/services/toast-store.js', () => ({ toast: { success: mocks.success } }));
vi.mock('../../src/services/sse.js', () => ({ refreshAnalytics: mocks.refresh }));

import {
  RemovedConnectionRow,
  RemovedConnectionsToggle,
} from '../../src/components/RemovedConnections';
import {
  removedConnections,
  type RemovedConnection,
} from '../../src/services/connection-reliability';

const removed = (over: Partial<RemovedConnection> = {}): RemovedConnection => ({
  id: 'old',
  provider: 'openai',
  auth_type: 'api_key',
  label: 'Work',
  provider_name: null,
  removed_at: '2026-12-20T10:00:00.000Z',
  attempts: 40,
  failed: 4,
  succeeded: 36,
  cost_usd: 8,
  ...over,
});

const inTable = (row: () => unknown) => (
  <table>
    <tbody>{row() as never}</tbody>
  </table>
);

beforeEach(() => {
  vi.clearAllMocks();
  mocks.erase.mockResolvedValue({ ok: true });
});

describe('Erase history', () => {
  const show = () => {
    const onOpen = vi.fn();
    render(() => inTable(() => <RemovedConnectionRow connection={removed()} onOpen={onOpen} />));
    const button = screen.getByRole('button', { name: 'Erase the history of OpenAI · Work' });
    return { onOpen, button };
  };
  const dialog = () => screen.queryByRole('alertdialog');

  it('asks first, and leaves everything when the answer is no', async () => {
    const { onOpen, button } = show();
    fireEvent.keyDown(button, { key: 'Enter' });
    fireEvent.click(button);
    expect(dialog()!.textContent).toContain('Erase the history of OpenAI · Work?');
    expect(dialog()!.textContent).toContain('This cannot be undone.');
    await waitFor(() => expect(document.activeElement?.textContent).toBe('Cancel'));
    fireEvent.click(dialog()!);
    fireEvent.keyDown(dialog()!, { key: 'a' });
    expect(dialog()).not.toBeNull();
    fireEvent.keyDown(dialog()!, { key: 'Escape' });
    expect(dialog()).toBeNull();
    fireEvent.click(button);
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(dialog()).toBeNull();
    fireEvent.click(button);
    fireEvent.click(document.querySelector('.modal-overlay')!);
    expect(dialog()).toBeNull();
    expect(mocks.erase).not.toHaveBeenCalled();
    // Nothing of the question opens the requests of the row behind it.
    expect(onOpen).not.toHaveBeenCalled();
  });

  it('erases the history, says so and refreshes the figures', async () => {
    let finish!: () => void;
    mocks.erase.mockReturnValue(new Promise<void>((resolve) => (finish = resolve)));
    const { button } = show();
    fireEvent.click(button);
    fireEvent.click(screen.getByRole('button', { name: 'Erase history' }));
    expect(mocks.erase).toHaveBeenCalledWith('old');
    // While it runs, nothing closes the question.
    fireEvent.keyDown(dialog()!, { key: 'Escape' });
    expect(dialog()).not.toBeNull();
    expect((screen.getByRole('button', { name: 'Cancel' }) as HTMLButtonElement).disabled).toBe(
      true,
    );
    finish();
    await waitFor(() => expect(dialog()).toBeNull());
    expect(mocks.success).toHaveBeenCalledWith('The history of OpenAI · Work is erased');
    expect(mocks.refresh).toHaveBeenCalled();
    // The list leaves it out at once, whatever the server still answers.
    const row = { connection_id: 'old', removed_at: '2026-12-20T10:00:00.000Z' } as never;
    expect(
      removedConnections([row, { ...(row as object), connection_id: 'other' } as never]),
    ).toHaveLength(1);
  });

  it('keeps the question open when the erase fails', async () => {
    mocks.erase.mockRejectedValue(new Error('down'));
    const { button } = show();
    fireEvent.click(button);
    fireEvent.click(screen.getByRole('button', { name: 'Erase history' }));
    await waitFor(() =>
      expect((screen.getByRole('button', { name: 'Cancel' }) as HTMLButtonElement).disabled).toBe(
        false,
      ),
    );
    expect(dialog()).not.toBeNull();
    expect(mocks.refresh).not.toHaveBeenCalled();
  });
});

describe('RemovedConnectionRow', () => {
  it('shows a removed connection greyed, with its removal day, and opens its requests', () => {
    const onOpen = vi.fn();
    const { container } = render(() =>
      inTable(() => <RemovedConnectionRow connection={removed()} onOpen={onOpen} />),
    );
    const tr = container.querySelector('tr')!;
    expect(tr.className).toBe('data-table__row--removed');
    expect(tr.textContent).toContain('OpenAI');
    expect(tr.textContent).toContain('Removed Dec 20');
    expect([...tr.querySelectorAll('.rel-col')].map((c) => c.textContent)).toEqual([
      '40',
      '4',
      '90.0%',
    ]);
    fireEvent.click(tr);
    fireEvent.keyDown(tr, { key: 'Enter' });
    fireEvent.keyDown(tr, { key: 'a' });
    expect(onOpen).toHaveBeenCalledTimes(2);
    expect(onOpen).toHaveBeenCalledWith('old');
  });

  it('names a removed custom provider, and shows a dash without attempts', () => {
    const { container } = render(() =>
      inTable(() => (
        <RemovedConnectionRow
          connection={removed({
            provider: 'custom:cp',
            provider_name: 'Lab',
            attempts: 0,
            succeeded: 0,
          })}
          onOpen={() => undefined}
        />
      )),
    );
    expect(container.textContent).toContain('Lab');
    expect(container.querySelectorAll('.rel-col')[2]!.textContent).toBe('—');
  });

  it('falls back to the provider id when nothing names it', () => {
    const { container } = render(() =>
      inTable(() => (
        <RemovedConnectionRow
          connection={removed({ provider: 'nobody' })}
          onOpen={() => undefined}
        />
      )),
    );
    expect(container.textContent).toContain('nobody');
  });
});

describe('RemovedConnectionsToggle', () => {
  it('counts the removed connections with what they spent, and shows them', () => {
    const onToggle = vi.fn();
    const { container } = render(() =>
      inTable(() => (
        <RemovedConnectionsToggle list={[removed()]} shown={false} onToggle={onToggle} />
      )),
    );
    expect(container.textContent).toBe('1 removed connection · 40 attempts · $8.00Show');
    fireEvent.click(screen.getByRole('button', { name: 'Show' }));
    expect(onToggle).toHaveBeenCalledTimes(1);
  });

  it('says how many without dollars when none is known, and offers to hide them', () => {
    const { container } = render(() =>
      inTable(() => (
        <RemovedConnectionsToggle
          list={[
            removed({ cost_usd: null, attempts: 1 }),
            removed({ id: 'b', cost_usd: null, attempts: 0 }),
          ]}
          shown
          onToggle={() => undefined}
        />
      )),
    );
    expect(container.textContent).toBe('2 removed connections · 1 attemptHide');
    expect(screen.getByRole('button', { name: 'Hide' }).getAttribute('aria-expanded')).toBe('true');
  });
});
