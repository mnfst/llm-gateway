import { fireEvent, render, screen } from '@solidjs/testing-library';
import { createSignal } from 'solid-js';
import { describe, expect, it, vi } from 'vitest';
import type { TagFilters } from 'manifest-shared';
import { ColumnFilters, ColumnHeader, ColumnsMenu } from '../../src/components/ListViewControls';
import type { ListView } from '../../src/services/list-view';
import type { ViewColumn } from '../../src/services/api/list-views';
import { defaultColumnLabel } from '../../src/services/list-view-model';

const LIST = {
  base: ['key', 'tags', 'cost'],
  labels: { key: 'Key', tags: 'Tags', cost: 'Cost' },
  locked: ['key'],
  defaultHidden: ['tags'],
};
/** The columns the fake list can show and does not. */
const HIDDEN = ['tags', 'platform', 'tag:user'];

function fakeListView(initial: ViewColumn[], customized = false, editable = true) {
  const [view, setView] = createSignal(initial);
  const actions = {
    move: vi.fn(),
    moveTo: vi.fn(),
    hide: vi.fn(),
    show: vi.fn(),
    rename: vi.fn(),
    reset: vi.fn(),
  };
  const listView: ListView = {
    view,
    choices: () =>
      [...view().map((column) => column.id), ...HIDDEN].map((id, index) => ({
        id,
        label: view()[index]?.label ?? defaultColumnLabel(id, LIST),
        visible: index < view().length,
        locked: LIST.locked.includes(id),
      })),
    ready: () => true,
    editable: () => editable,
    customized: () => customized,
    label: (column) => column.label ?? defaultColumnLabel(column.id, LIST),
    defaultLabel: (id) => defaultColumnLabel(id, LIST),
    isLocked: (id) => LIST.locked.includes(id),
    ...actions,
  };
  return { listView, setView, ...actions };
}

const VIEW: ViewColumn[] = [{ id: 'key' }, { id: 'tag:team', label: 'Team' }, { id: 'cost' }];

function renderHeaders(view = VIEW, editable = true) {
  const fake = fakeListView(view, false, editable);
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

  it('hides a column, except a locked one', () => {
    const { hide } = renderHeaders();
    openMenu('Key');
    expect(screen.queryByRole('button', { name: 'Hide column' })).toBeNull();
    openMenu('Key');
    openMenu('Cost');
    fireEvent.click(screen.getByRole('button', { name: 'Hide column' }));
    expect(hide).toHaveBeenCalledWith('cost');
  });

  it('renames a column on Enter', () => {
    const { rename } = renderHeaders();
    openMenu('Team');
    fireEvent.click(screen.getByRole('button', { name: 'Rename' }));
    const input = screen.getByRole('textbox', { name: 'Name of the team column' });
    expect((input as HTMLInputElement).value).toBe('Team');
    fireEvent.input(input, { target: { value: 'Squad' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(rename).toHaveBeenCalledWith('tag:team', 'Squad');
    expect(screen.queryByRole('textbox')).toBeNull();
  });

  it('renames on blur, and the default name clears the custom heading', () => {
    const { rename } = renderHeaders();
    openMenu('Team');
    fireEvent.click(screen.getByRole('button', { name: 'Rename' }));
    const input = screen.getByRole('textbox');
    fireEvent.input(input, { target: { value: 'team' } });
    fireEvent.blur(input);
    expect(rename).toHaveBeenCalledWith('tag:team', '');
  });

  it('saves nothing when a rename is opened and left as it is', () => {
    const { rename } = renderHeaders();
    openMenu('Team');
    fireEvent.click(screen.getByRole('button', { name: 'Rename' }));
    fireEvent.blur(screen.getByRole('textbox'));
    expect(rename).not.toHaveBeenCalled();
    openMenu('Team');
    fireEvent.click(screen.getByRole('button', { name: 'Rename' }));
    const input = screen.getByRole('textbox');
    fireEvent.input(input, { target: { value: '  Team ' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(rename).not.toHaveBeenCalled();
  });

  it('follows a rename without being rendered again', () => {
    const { container, setView } = renderHeaders();
    setView([{ id: 'key' }, { id: 'tag:team', label: 'Squad' }, { id: 'cost' }]);
    expect(container.querySelectorAll('th')[1]!.textContent).toBe('Squad');
    openMenu('Squad');
    fireEvent.click(screen.getByRole('button', { name: 'Rename' }));
    expect((screen.getByRole('textbox') as HTMLInputElement).value).toBe('Squad');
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

  it('is plain text, with nothing to arrange, until the list is editable', () => {
    const { container, moveTo } = renderHeaders(VIEW, false);
    const headings = [...container.querySelectorAll('th')];
    expect(headings.map((th) => th.textContent)).toEqual(['Key', 'Team', 'Cost']);
    expect(screen.queryByRole('button', { name: 'Team column options' })).toBeNull();
    expect(headings[1]!.draggable).toBe(false);
    fireEvent.dragStart(headings[0]!);
    const over = new Event('dragover', { bubbles: true, cancelable: true });
    headings[1]!.dispatchEvent(over);
    expect(over.defaultPrevented).toBe(false);
    fireEvent.dragEnd(headings[0]!);
    expect(moveTo).not.toHaveBeenCalled();
  });

  it('cancels a rename on Escape', () => {
    const { rename } = renderHeaders();
    openMenu('Team');
    fireEvent.click(screen.getByRole('button', { name: 'Rename' }));
    const input = screen.getByRole('textbox');
    fireEvent.keyDown(input, { key: 'a' });
    fireEvent.keyDown(input, { key: 'Escape' });
    expect(rename).not.toHaveBeenCalled();
    expect(screen.queryByRole('textbox')).toBeNull();
  });

  it('closes its menu on Escape, on an outside click and on scroll', () => {
    renderHeaders();
    const isOpen = () => screen.queryByRole('button', { name: 'Rename' }) !== null;
    openMenu('Team');
    fireEvent.keyDown(document, { key: 'a' });
    expect(isOpen()).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Rename' }).parentElement!);
    expect(isOpen()).toBe(true);
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(isOpen()).toBe(false);
    openMenu('Team');
    fireEvent.click(document.body);
    expect(isOpen()).toBe(false);
    openMenu('Team');
    fireEvent.scroll(window);
    expect(isOpen()).toBe(false);
    openMenu('Team');
    openMenu('Team');
    expect(isOpen()).toBe(false);
  });

  it('moves a column where it is dropped', () => {
    const { container, moveTo } = renderHeaders();
    const [key, team, cost] = [...container.querySelectorAll('th')] as HTMLElement[];
    const dataTransfer = { setData: vi.fn(), effectAllowed: '' };
    fireEvent.dragStart(cost!, { dataTransfer });
    expect(dataTransfer.setData).toHaveBeenCalledWith('text/plain', 'cost');
    expect(dataTransfer.effectAllowed).toBe('move');
    // Over itself: not a place to drop.
    fireEvent.dragOver(cost!);
    expect(cost!.classList.contains('list-view-th--drop')).toBe(false);
    fireEvent.dragOver(team!);
    expect(team!.classList.contains('list-view-th--drop')).toBe(true);
    fireEvent.dragLeave(team!);
    expect(team!.classList.contains('list-view-th--drop')).toBe(false);
    fireEvent.dragOver(key!);
    fireEvent.drop(key!);
    expect(moveTo).toHaveBeenCalledWith('cost', 'key');
    expect(key!.classList.contains('list-view-th--drop')).toBe(false);
  });

  it('ignores a drop or a drag-over that no column drag started', () => {
    const { container, moveTo } = renderHeaders();
    const [key, team] = [...container.querySelectorAll('th')] as HTMLElement[];
    fireEvent.dragOver(team!);
    expect(team!.classList.contains('list-view-th--drop')).toBe(false);
    fireEvent.drop(team!);
    // A drag without a dataTransfer (some browsers, synthetic events) still tracks the column.
    fireEvent.dragStart(key!);
    fireEvent.dragEnd(key!);
    fireEvent.drop(team!);
    expect(moveTo).not.toHaveBeenCalled();
  });
});

describe('ColumnsMenu', () => {
  const open = () => fireEvent.click(screen.getByRole('button', { name: /Columns/ }));

  it('lists every column with a switch and shows or hides it', () => {
    const { listView, hide, show } = fakeListView(VIEW);
    render(() => <ColumnsMenu listView={listView} />);
    open();
    const switches = screen.getAllByRole('switch');
    expect(switches.map((s) => [s.textContent, s.getAttribute('aria-checked')])).toEqual([
      ['Key', 'true'],
      ['Teamteam', 'true'],
      ['Cost', 'true'],
      ['Tags', 'false'],
      ['Platform', 'false'],
      ['user', 'false'],
    ]);
    expect((switches[0] as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(switches[2]!);
    expect(hide).toHaveBeenCalledWith('cost');
    fireEvent.click(screen.getByRole('switch', { name: 'user' }));
    expect(show).toHaveBeenCalledWith('tag:user');
    // Still open: several columns can be switched in one visit.
    expect(screen.getAllByRole('switch').length).toBe(6);
    open();
    expect(screen.queryByRole('switch')).toBeNull();
  });

  it('offers a reset only once the columns were arranged', () => {
    const plain = fakeListView(VIEW);
    const first = render(() => <ColumnsMenu listView={plain.listView} />);
    open();
    expect(screen.queryByRole('button', { name: 'Reset to default columns' })).toBeNull();
    first.unmount();

    const arranged = fakeListView(VIEW, true);
    render(() => <ColumnsMenu listView={arranged.listView} />);
    open();
    fireEvent.click(screen.getByRole('button', { name: 'Reset to default columns' }));
    expect(arranged.reset).toHaveBeenCalled();
    expect(screen.queryByRole('switch')).toBeNull();
  });

  it('stays open while its list scrolls and closes on an outside click', () => {
    const { listView } = fakeListView(VIEW);
    render(() => <ColumnsMenu listView={listView} />);
    open();
    fireEvent.scroll(window);
    expect(screen.getAllByRole('switch').length).toBe(6);
    fireEvent.click(document.body);
    expect(screen.queryByRole('switch')).toBeNull();
  });
});

describe('ColumnsMenu until the list is editable', () => {
  it('shows nothing', () => {
    const { listView } = fakeListView(VIEW, false, false);
    render(() => <ColumnsMenu listView={listView} />);
    expect(screen.queryByRole('button', { name: /Columns/ })).toBeNull();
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
