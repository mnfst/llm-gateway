import { fireEvent, render, screen } from '@solidjs/testing-library';
import { describe, expect, it, vi } from 'vitest';
import {
  RemovedConnectionRow,
  RemovedConnectionsToggle,
} from '../../src/components/RemovedConnections';
import type { RemovedConnection } from '../../src/services/connection-reliability';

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
