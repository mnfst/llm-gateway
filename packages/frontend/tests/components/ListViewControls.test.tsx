import { fireEvent, render, screen } from '@solidjs/testing-library';
import { createSignal } from 'solid-js';
import { describe, expect, it, vi } from 'vitest';
import type { TagFilters } from 'manifest-shared';
import { ColumnFilters, ColumnHeader } from '../../src/components/ListViewControls';
import type { ListView } from '../../src/services/list-view';
import type { ViewColumn } from '../../src/services/api/list-views';
import { defaultColumnLabel } from '../../src/services/list-view-model';

const LIST = {
  base: ['key', 'cost'],
  labels: { key: 'Key', cost: 'Cost' },
  locked: ['key'],
  tagsAfter: 'key',
};

function fakeListView(initial: ViewColumn[]) {
  const [view, setView] = createSignal(initial);
  const listView: ListView = {
    view,
    ready: () => true,
    label: (column) => column.label ?? defaultColumnLabel(column.id, LIST),
  };
  return { listView, setView };
}

const VIEW: ViewColumn[] = [{ id: 'key' }, { id: 'tag:team', label: 'Team' }, { id: 'cost' }];

function renderHeaders(view = VIEW) {
  const fake = fakeListView(view);
  const result = render(() => (
    <table>
      <thead>
        <tr>
          {view.map((column) => (
            <ColumnHeader
              listView={fake.listView}
              columnId={column.id}
              class="sized"
              tooltip={column.id === 'cost' ? 'What it cost' : undefined}
            />
          ))}
        </tr>
      </thead>
    </table>
  ));
  return { ...fake, ...result };
}
describe('ColumnHeader', () => {
  it('shows the heading of each column, renamed or not', () => {
    const { container } = renderHeaders();
    const headings = [...container.querySelectorAll('th')];
    expect(headings.map((th) => th.textContent)).toEqual(['Key', 'Team', 'Cost']);
    expect(headings[1]!.getAttribute('data-col')).toBe('tag:team');
    expect(headings[1]!.classList.contains('sized')).toBe(true);
  });

  it('follows a rename without being rendered again', () => {
    const { container, setView } = renderHeaders();
    setView([{ id: 'key' }, { id: 'tag:team', label: 'Squad' }, { id: 'cost' }]);
    expect(container.querySelectorAll('th')[1]!.textContent).toBe('Squad');
    // A column that left the view keeps a heading until its cell goes.
    setView([{ id: 'key' }]);
    expect(container.querySelectorAll('th')[1]!.getAttribute('data-col')).toBe('tag:team');
  });

  it('shows the help text of a column beside its heading', () => {
    const { container } = renderHeaders();
    const headings = [...container.querySelectorAll('th')];
    expect(headings[2]!.querySelector('[aria-label="Info: What it cost"]')).not.toBeNull();
    expect(headings[1]!.querySelector('[aria-label^="Info:"]')).toBeNull();
  });

  it('offers nothing to arrange the columns: an agent or the CLI does that', () => {
    const { container } = renderHeaders();
    expect(container.querySelector('th button')).toBeNull();
    expect(container.querySelector('th[draggable="true"]')).toBeNull();
  });
});

describe('ColumnFilters', () => {
  function renderFilters(initial: TagFilters = {}) {
    const { listView } = fakeListView([
      { id: 'key' },
      { id: 'platform' },
      { id: 'tag:team', label: 'Team' },
    ]);
    const [filters, setFilters] = createSignal(initial);
    const onChange = vi.fn((next: TagFilters) => setFilters(next));
    const result = render(() => (
      <ColumnFilters
        listView={listView}
        filters={filters()}
        onChange={onChange}
        values={(name) => (name === '@platform' ? ['openclaw', 'my-tool'] : ['growth', 'content'])}
      />
    ));
    return { onChange, unmount: result.unmount };
  }

  it('shows one select per tag or platform column', () => {
    renderFilters();
    expect(screen.getByRole('button', { name: 'Filter by Platform' }).textContent).toBe(
      'Any Platform',
    );
    expect(screen.getByRole('button', { name: 'Filter by Team' }).textContent).toBe('Any Team');
    expect(screen.queryByRole('button', { name: 'Filter by Key' })).toBeNull();
  });

  it('picks values of a column and names the column in the trigger', () => {
    const { onChange } = renderFilters();
    fireEvent.click(screen.getByRole('button', { name: 'Filter by Team' }));
    fireEvent.click(screen.getByRole('option', { name: 'growth' }));
    expect(onChange).toHaveBeenLastCalledWith({ team: 'growth' });
    expect(screen.getByRole('button', { name: 'Filter by Team' }).textContent).toBe('Team: growth');
    fireEvent.click(screen.getByRole('option', { name: 'content' }));
    expect(onChange).toHaveBeenLastCalledWith({ team: ['growth', 'content'] });
    expect(screen.getByRole('button', { name: 'Filter by Team' }).textContent).toBe(
      'Team: 2 selected',
    );
  });

  it('labels platforms by their name and keeps a picked value the list no longer offers', () => {
    renderFilters({ '@platform': 'hermes' });
    fireEvent.click(screen.getByRole('button', { name: 'Filter by Platform' }));
    expect(screen.getAllByRole('option').map((option) => option.textContent)).toEqual([
      'Any Platform',
      'OpenClaw',
      'my-tool',
      'Hermes Agent',
    ]);
  });

  it('keeps the filters of the names without a column', () => {
    const { onChange } = renderFilters({ project: 'website' });
    fireEvent.click(screen.getByRole('button', { name: 'Filter by Team' }));
    fireEvent.click(screen.getByRole('option', { name: 'growth' }));
    expect(onChange).toHaveBeenLastCalledWith({ project: 'website', team: 'growth' });
  });

  it('stops at the number of values and of names a filter may hold', () => {
    const twenty = Array.from({ length: 20 }, (_, i) => `v${i}`);
    const first = renderFilters({ team: twenty });
    fireEvent.click(screen.getByRole('button', { name: 'Filter by Team' }));
    // A 21st value cannot be picked; a picked one can still be unpicked.
    expect((screen.getByRole('option', { name: 'growth' }) as HTMLButtonElement).disabled).toBe(
      true,
    );
    expect((screen.getByRole('option', { name: 'v0' }) as HTMLButtonElement).disabled).toBe(false);
    first.unmount();

    // Twenty names are filtered already, none of them "team".
    const names = Object.fromEntries(twenty.map((name) => [`n${name}`, 'x']));
    renderFilters(names);
    fireEvent.click(screen.getByRole('button', { name: 'Filter by Team' }));
    expect((screen.getByRole('option', { name: 'growth' }) as HTMLButtonElement).disabled).toBe(
      true,
    );
  });
});
