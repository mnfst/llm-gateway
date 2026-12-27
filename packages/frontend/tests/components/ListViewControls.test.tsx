// @vitest-environment jsdom
import { fireEvent, render, screen } from '@solidjs/testing-library';
import { createSignal } from 'solid-js';
import { describe, expect, it, vi } from 'vitest';
import type { TagFilters } from 'manifest-shared';
import {
  AddColumnHeader,
  ColumnFilters,
  ColumnHeader,
} from '../../src/components/ListViewControls';
import type { ListView } from '../../src/services/list-view';
import type { ViewColumn } from '../../src/services/api/list-views';
import { defaultColumnLabel } from '../../src/services/list-view-model';

const LIST = {
  base: ['key', 'cost'],
  labels: { key: 'Key', cost: 'Cost' },
  locked: ['key'],
  tagsAfter: 'key',
};

function fakeListView(initial: ViewColumn[], hidden: ViewColumn[] = [], editable = true) {
  const [view, setView] = createSignal(initial);
  const actions = { move: vi.fn(), hide: vi.fn(), add: vi.fn() };
  const listView: ListView = {
    view,
    hidden: () => hidden,
    ready: () => true,
    editable: () => editable,
    label: (column) => column.label ?? defaultColumnLabel(column.id, LIST),
    isLocked: (id) => LIST.locked.includes(id),
    ...actions,
  };
  return { listView, setView, ...actions };
}

const VIEW: ViewColumn[] = [{ id: 'key' }, { id: 'tag:team', label: 'Team' }, { id: 'cost' }];

function renderHeaders(view = VIEW, editable = true) {
  const fake = fakeListView(view, [], editable);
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
const openMenu = (label: string) =>
  fireEvent.click(screen.getByRole('button', { name: `${label} column options` }));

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

  it('moves a column left and right from its menu', () => {
    const { move } = renderHeaders();
    openMenu('Team');
    fireEvent.click(screen.getByRole('button', { name: 'Move left' }));
    expect(move).toHaveBeenCalledWith('tag:team', -1);
    expect(screen.queryByRole('button', { name: 'Move left' })).toBeNull();
    openMenu('Team');
    fireEvent.click(screen.getByRole('button', { name: 'Move right' }));
    expect(move).toHaveBeenCalledWith('tag:team', 1);
  });

  it('cannot move the first column left or the last one right', () => {
    renderHeaders();
    openMenu('Key');
    expect((screen.getByRole('button', { name: 'Move left' }) as HTMLButtonElement).disabled).toBe(
      true,
    );
    openMenu('Key');
    openMenu('Cost');
    expect((screen.getByRole('button', { name: 'Move right' }) as HTMLButtonElement).disabled).toBe(
      true,
    );
  });

  it('hides a column, except a locked one, and offers no rename', () => {
    const { hide } = renderHeaders();
    openMenu('Key');
    expect(screen.queryByRole('button', { name: 'Hide' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Rename' })).toBeNull();
    openMenu('Key');
    openMenu('Team');
    fireEvent.click(screen.getByRole('button', { name: 'Hide' }));
    expect(hide).toHaveBeenCalledWith('tag:team');
  });

  it('is plain text, with nothing to arrange, until the list is editable', () => {
    const { container } = renderHeaders(VIEW, false);
    expect(container.querySelector('th button')).toBeNull();
    expect(container.querySelectorAll('th')[1]!.textContent).toBe('Team');
  });

  it('closes its menu on Escape, on an outside click, and when a scroll moves the heading', () => {
    renderHeaders();
    const isOpen = () => screen.queryByRole('button', { name: 'Move left' }) !== null;
    openMenu('Team');
    fireEvent.keyDown(document, { key: 'Enter' });
    expect(isOpen()).toBe(true);
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(isOpen()).toBe(false);

    openMenu('Team');
    fireEvent.click(screen.getByRole('button', { name: 'Move left' }).parentElement!);
    expect(isOpen()).toBe(true);
    fireEvent.click(document.body);
    expect(isOpen()).toBe(false);

    openMenu('Team');
    // A scroll that leaves the heading where it was keeps the menu.
    fireEvent.scroll(window);
    expect(isOpen()).toBe(true);
    const trigger = screen.getByRole('button', { name: 'Team column options' });
    vi.spyOn(trigger, 'getBoundingClientRect').mockReturnValue({ left: 40, top: 0 } as DOMRect);
    fireEvent.scroll(window);
    expect(isOpen()).toBe(false);
  });

  it('hangs its menu from the right edge of a heading in the right half of the window', () => {
    renderHeaders();
    const trigger = screen.getByRole('button', { name: 'Cost column options' });
    vi.spyOn(trigger, 'getBoundingClientRect').mockReturnValue({
      left: window.innerWidth - 50,
      right: window.innerWidth - 10,
      top: 0,
      bottom: 20,
    } as DOMRect);
    fireEvent.click(trigger);
    const menu = document.querySelector<HTMLElement>('.list-view-menu')!;
    expect(menu.style.right).toBe('10px');
    expect(menu.style.top).toBe('24px');
  });
});

describe('AddColumnHeader', () => {
  const HIDDEN: ViewColumn[] = [{ id: 'tag:user' }, { id: 'tag:client', label: 'Customer' }];
  function renderAdd(hidden = HIDDEN, editable = true) {
    const fake = fakeListView(VIEW, hidden, editable);
    const result = render(() => (
      <table>
        <thead>
          <tr>
            <AddColumnHeader listView={fake.listView} class="last" />
          </tr>
        </thead>
      </table>
    ));
    return { ...fake, ...result };
  }
  const openAdd = () => fireEvent.click(screen.getByRole('button', { name: 'Add a column' }));
  const offered = () =>
    [...document.querySelectorAll('.list-view-add__menu .action-menu__item')].map(
      (item) => item.textContent,
    );

  it('lists the hidden columns and brings the picked one back', () => {
    const { add, container } = renderAdd();
    expect(container.querySelector('th')!.classList.contains('last')).toBe(true);
    openAdd();
    expect(offered()).toEqual(['user', 'Customer']);
    fireEvent.click(screen.getByRole('button', { name: 'Customer' }));
    expect(add).toHaveBeenCalledWith('tag:client');
    expect(offered()).toEqual([]);
  });

  it('searches the hidden columns by their heading, and starts over when reopened', () => {
    renderAdd();
    openAdd();
    fireEvent.input(screen.getByRole('searchbox', { name: 'Search columns' }), {
      target: { value: ' CUST' },
    });
    expect(offered()).toEqual(['Customer']);
    fireEvent.input(screen.getByRole('searchbox'), { target: { value: 'zzz' } });
    expect(screen.getByText('No column matches')).toBeDefined();
    openAdd();
    openAdd();
    expect(offered()).toEqual(['user', 'Customer']);
  });

  it('says so when no column is hidden', () => {
    renderAdd([]);
    openAdd();
    expect(screen.getByText('No hidden column')).toBeDefined();
  });

  it('offers nothing until the list is editable', () => {
    const { container } = renderAdd(HIDDEN, false);
    expect(container.querySelector('th button')).toBeNull();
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
    expect(screen.getByRole('button', { name: /^Filter by Platform:/ }).textContent).toBe(
      'Any Platform',
    );
    expect(screen.getByRole('button', { name: /^Filter by Team:/ }).textContent).toBe('Any Team');
    expect(screen.queryByRole('button', { name: 'Filter by Key' })).toBeNull();
  });

  it('picks values of a column and names the column in the trigger', () => {
    const { onChange } = renderFilters();
    fireEvent.click(screen.getByRole('button', { name: /^Filter by Team:/ }));
    fireEvent.click(screen.getByRole('option', { name: 'growth' }));
    expect(onChange).toHaveBeenLastCalledWith({ team: 'growth' });
    expect(screen.getByRole('button', { name: /^Filter by Team:/ }).textContent).toBe(
      'Team: growth',
    );
    fireEvent.click(screen.getByRole('option', { name: 'content' }));
    expect(onChange).toHaveBeenLastCalledWith({ team: ['growth', 'content'] });
    expect(screen.getByRole('button', { name: /^Filter by Team:/ }).textContent).toBe(
      'Team: 2 selected',
    );
  });

  it('labels platforms by their name and keeps a picked value the list no longer offers', () => {
    renderFilters({ '@platform': 'hermes' });
    fireEvent.click(screen.getByRole('button', { name: /^Filter by Platform:/ }));
    expect(screen.getAllByRole('option').map((option) => option.textContent)).toEqual([
      'Any Platform',
      'OpenClaw',
      'my-tool',
      'Hermes Agent',
    ]);
  });

  it('keeps the filters of the names without a column', () => {
    const { onChange } = renderFilters({ project: 'website' });
    fireEvent.click(screen.getByRole('button', { name: /^Filter by Team:/ }));
    fireEvent.click(screen.getByRole('option', { name: 'growth' }));
    expect(onChange).toHaveBeenLastCalledWith({ project: 'website', team: 'growth' });
  });

  it('stops at the number of values and of names a filter may hold', () => {
    const twenty = Array.from({ length: 20 }, (_, i) => `v${i}`);
    const first = renderFilters({ team: twenty });
    fireEvent.click(screen.getByRole('button', { name: /^Filter by Team:/ }));
    // A 21st value cannot be picked; a picked one can still be unpicked.
    expect((screen.getByRole('option', { name: 'growth' }) as HTMLButtonElement).disabled).toBe(
      true,
    );
    expect((screen.getByRole('option', { name: 'v0' }) as HTMLButtonElement).disabled).toBe(false);
    first.unmount();

    // Twenty names are filtered already, none of them "team".
    const names = Object.fromEntries(twenty.map((name) => [`n${name}`, 'x']));
    renderFilters(names);
    fireEvent.click(screen.getByRole('button', { name: /^Filter by Team:/ }));
    expect((screen.getByRole('option', { name: 'growth' }) as HTMLButtonElement).disabled).toBe(
      true,
    );
  });
});
