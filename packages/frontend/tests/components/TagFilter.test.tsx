import { describe, it, expect, vi } from 'vitest';
import { createSignal } from 'solid-js';
import { fireEvent, render } from '@solidjs/testing-library';
import { MAX_TAG_FILTERS, MAX_TAG_FILTER_VALUES, type TagFilters } from 'manifest-shared';
import TagFilter, { tagFilterOptionsFrom } from '../../src/components/TagFilter';
import { TagsCell } from '../../src/components/message-table-cells';
import type { MessageRow } from '../../src/components/message-table-types';

const options = [
  { name: 'team', values: ['growth', 'data'] },
  { name: 'project', values: ['website'] },
];

const open = (getByRole: (role: string, opts?: object) => HTMLElement) =>
  fireEvent.click(getByRole('button', { name: /Filter by tags/ }));
const valueNames = (container: HTMLElement) =>
  [...container.querySelectorAll('.tag-filter__values .tag-filter__value-text')].map(
    (node) => node.textContent,
  );

describe('TagFilter', () => {
  it('renders nothing when there is no name to offer and no active filter', () => {
    const { container } = render(() => (
      <TagFilter options={[]} tagFilters={{}} onChange={vi.fn()} />
    ));
    expect(container.querySelector('[data-testid="tag-filter"]')).toBeNull();
  });

  it('summarizes the selection on the trigger', () => {
    const [filters, setFilters] = createSignal<TagFilters>({});
    const { getByRole } = render(() => (
      <TagFilter options={options} tagFilters={filters()} onChange={vi.fn()} />
    ));
    const trigger = getByRole('button', { name: /Filter by tags/ });
    expect(trigger.textContent).toBe('Tags');
    setFilters({ team: 'growth' });
    expect(trigger.textContent).toBe('team: growth');
    expect(trigger.classList.contains('tag-filter__trigger--active')).toBe(true);
    setFilters({ team: ['growth', 'data'], project: 'website' });
    expect(trigger.textContent).toBe('Tags: 3 selected');
  });

  it('lists the names on the left and the values of the highlighted one on the right', () => {
    const { getByRole, container } = render(() => (
      <TagFilter options={options} tagFilters={{ project: 'website' }} onChange={vi.fn()} />
    ));
    open(getByRole);
    const names = [...container.querySelectorAll('.tag-filter__name')];
    expect(names.map((n) => n.querySelector('.tag-filter__name-text')?.textContent)).toEqual([
      'team',
      'project',
    ]);
    // The first name holding a selection is highlighted and shows its count.
    expect(names[1]!.getAttribute('aria-selected')).toBe('true');
    expect(names[1]!.querySelector('.tag-filter__count')?.textContent).toBe('1');
    expect(valueNames(container)).toEqual(['Any project', 'website']);

    fireEvent.click(names[0]!);
    expect(valueNames(container)).toEqual(['Any team', 'growth', 'data']);
  });

  it('toggles several values of one name and keeps the other names', () => {
    const onChange = vi.fn();
    const [filters, setFilters] = createSignal<TagFilters>({ project: 'website' });
    onChange.mockImplementation((next: TagFilters) => setFilters(next));
    const { getByRole } = render(() => (
      <TagFilter options={options} tagFilters={filters()} onChange={onChange} />
    ));
    open(getByRole);
    fireEvent.click(getByRole('option', { name: /team/ }));
    fireEvent.click(getByRole('option', { name: 'growth' }));
    expect(onChange).toHaveBeenLastCalledWith({ project: 'website', team: 'growth' });
    fireEvent.click(getByRole('option', { name: 'data' }));
    expect(onChange).toHaveBeenLastCalledWith({ project: 'website', team: ['growth', 'data'] });
    // The panel stays open across picks.
    expect(getByRole('dialog', { name: 'Tags' })).toBeTruthy();
    fireEvent.click(getByRole('option', { name: 'growth' }));
    expect(onChange).toHaveBeenLastCalledWith({ project: 'website', team: 'data' });
    fireEvent.click(getByRole('option', { name: 'Any team' }));
    expect(onChange).toHaveBeenLastCalledWith({ project: 'website' });
  });

  it('keeps an active name and value the options no longer list, so they can be removed', () => {
    const onChange = vi.fn();
    const { getByRole, container } = render(() => (
      <TagFilter options={[]} tagFilters={{ env: ['prod', 'qa'] }} onChange={onChange} />
    ));
    open(getByRole);
    expect(valueNames(container)).toEqual(['Any env', 'prod', 'qa']);
    fireEvent.click(getByRole('option', { name: 'qa' }));
    expect(onChange).toHaveBeenCalledWith({ env: 'prod' });
  });

  it('falls back to the first name once the highlighted one leaves the options', () => {
    const [current, setCurrent] = createSignal(options);
    const { getByRole, container } = render(() => (
      <TagFilter options={current()} tagFilters={{}} onChange={vi.fn()} />
    ));
    open(getByRole);
    fireEvent.click(getByRole('option', { name: /project/ }));
    setCurrent([options[0]!]);
    expect(valueNames(container)).toEqual(['Any team', 'growth', 'data']);
  });

  it('searches a long value list and says when nothing matches', () => {
    const values = Array.from({ length: 10 }, (_, i) => `v${i}`);
    const { getByRole, getByLabelText, container } = render(() => (
      <TagFilter options={[{ name: 'run', values }]} tagFilters={{}} onChange={vi.fn()} />
    ));
    open(getByRole);
    fireEvent.input(getByLabelText('Search run values'), { target: { value: 'V3' } });
    expect(valueNames(container)).toEqual(['Any run', 'v3']);
    fireEvent.input(getByLabelText('Search run values'), { target: { value: 'zzz' } });
    expect(container.querySelector('.tag-filter__empty')?.textContent).toBe('No value matches.');
  });

  it('disables new values past the per-name cap and new names past the filter cap', () => {
    const many = Array.from({ length: MAX_TAG_FILTER_VALUES + 1 }, (_, i) => `v${i}`);
    const { getByRole, unmount } = render(() => (
      <TagFilter
        options={[{ name: 'run', values: many }]}
        tagFilters={{ run: many.slice(0, MAX_TAG_FILTER_VALUES) }}
        onChange={vi.fn()}
      />
    ));
    open(getByRole);
    expect(
      (getByRole('option', { name: `v${MAX_TAG_FILTER_VALUES}` }) as HTMLButtonElement).disabled,
    ).toBe(true);
    expect((getByRole('option', { name: 'v0' }) as HTMLButtonElement).disabled).toBe(false);
    unmount();

    const full = Object.fromEntries(
      Array.from({ length: MAX_TAG_FILTERS }, (_, i) => [`n${i}`, 'x']),
    );
    const second = render(() => (
      <TagFilter options={[{ name: 'zz', values: ['a'] }]} tagFilters={full} onChange={vi.fn()} />
    ));
    open(second.getByRole);
    fireEvent.click(second.getByRole('option', { name: 'zz' }));
    expect((second.getByRole('option', { name: 'a' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('clears every filter from the footer', () => {
    const onChange = vi.fn();
    const { getByRole } = render(() => (
      <TagFilter options={options} tagFilters={{ team: 'growth' }} onChange={onChange} />
    ));
    open(getByRole);
    expect(getByRole('dialog').textContent).toContain('1 selected');
    fireEvent.click(getByRole('button', { name: 'Clear all' }));
    expect(onChange).toHaveBeenCalledWith({});
  });

  it('disables Clear all with no filter', () => {
    const { getByRole } = render(() => (
      <TagFilter options={options} tagFilters={{}} onChange={vi.fn()} />
    ));
    open(getByRole);
    expect((getByRole('button', { name: 'Clear all' }) as HTMLButtonElement).disabled).toBe(true);
    expect(getByRole('dialog').textContent).toContain('No tag filter');
  });

  it('closes on Escape and on a click outside, not on a click inside', () => {
    const { getByRole, queryByRole } = render(() => (
      <TagFilter options={options} tagFilters={{}} onChange={vi.fn()} />
    ));
    open(getByRole);
    fireEvent.click(getByRole('option', { name: 'growth' }));
    expect(queryByRole('dialog')).toBeTruthy();
    fireEvent.keyDown(document, { key: 'Enter' });
    expect(queryByRole('dialog')).toBeTruthy();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(queryByRole('dialog')).toBeNull();
    open(getByRole);
    fireEvent.click(document.body);
    expect(queryByRole('dialog')).toBeNull();
  });
});

describe('TagFilter: the Platform entry', () => {
  it('lists Platform first when the keys have a platform, with platform names as values', () => {
    const onChange = vi.fn();
    const { getByRole, container } = render(() => (
      <TagFilter
        options={options}
        platforms={['openclaw', 'claude-code']}
        tagFilters={{}}
        onChange={onChange}
      />
    ));
    open(getByRole);
    const names = [...container.querySelectorAll('.tag-filter__name-text')].map(
      (n) => n.textContent,
    );
    expect(names).toEqual(['Platform', 'team', 'project']);
    expect(valueNames(container)).toEqual(['Any Platform', 'OpenClaw', 'Claude Code']);
    // The values are drawn checkmarks, not checkboxes.
    expect(container.querySelector('input[type="checkbox"]')).toBeNull();
    expect(container.querySelectorAll('.tag-filter__check')).toHaveLength(3);
    fireEvent.click(getByRole('option', { name: 'Claude Code' }));
    expect(onChange).toHaveBeenCalledWith({ '@platform': 'claude-code' });
  });

  it('shows no Platform entry when no key has a platform', () => {
    const { getByRole, container } = render(() => (
      <TagFilter options={options} platforms={[]} tagFilters={{}} onChange={vi.fn()} />
    ));
    open(getByRole);
    expect(container.textContent).not.toContain('Platform');
  });

  it('keeps a Platform filter of the URL, named and checked, even with no platform listed', () => {
    const { getByRole, container } = render(() => (
      <TagFilter options={[]} tagFilters={{ '@platform': 'hermes' }} onChange={vi.fn()} />
    ));
    const trigger = getByRole('button', { name: /Filter by tags/ });
    expect(trigger.textContent).toBe('Platform: Hermes Agent');
    open(getByRole);
    expect(valueNames(container)).toEqual(['Any Platform', 'Hermes Agent']);
    expect(container.querySelectorAll('.tag-filter__check--on')).toHaveLength(1);
    expect(getByRole('option', { name: 'Hermes Agent' }).getAttribute('aria-selected')).toBe(
      'true',
    );
  });
});

describe('TagFilter: keyboard', () => {
  const renderOpen = () => {
    const result = render(() => (
      <TagFilter options={options} platforms={['openclaw']} tagFilters={{}} onChange={vi.fn()} />
    ));
    open(result.getByRole);
    const namesList = result.getByRole('listbox', { name: 'Filter by' });
    const nameOption = (label: string) =>
      [...namesList.querySelectorAll<HTMLButtonElement>('[role="option"]')].find(
        (o) => o.textContent === label,
      )!;
    return { ...result, namesList, nameOption };
  };

  it('moves down and up the names column, wrapping at both ends', () => {
    const { namesList, nameOption } = renderOpen();
    nameOption('Platform').focus();
    fireEvent.keyDown(namesList, { key: 'ArrowDown' });
    expect(document.activeElement).toBe(nameOption('team'));
    fireEvent.keyDown(namesList, { key: 'ArrowDown' });
    fireEvent.keyDown(namesList, { key: 'ArrowDown' });
    expect(document.activeElement).toBe(nameOption('Platform'));
    fireEvent.keyDown(namesList, { key: 'ArrowUp' });
    expect(document.activeElement).toBe(nameOption('project'));
  });

  it('goes right to the first value and left back to the selected name', () => {
    const { namesList, nameOption, getByRole } = renderOpen();
    nameOption('team').focus();
    fireEvent.click(nameOption('team'));
    fireEvent.keyDown(namesList, { key: 'ArrowRight' });
    const any = getByRole('option', { name: 'Any team' });
    expect(document.activeElement).toBe(any);
    const valuesList = getByRole('listbox', { name: 'team values' });
    fireEvent.keyDown(valuesList, { key: 'ArrowDown' });
    expect(document.activeElement).toBe(getByRole('option', { name: 'growth' }));
    fireEvent.keyDown(valuesList, { key: 'ArrowUp' });
    fireEvent.keyDown(valuesList, { key: 'ArrowUp' });
    expect(document.activeElement).toBe(getByRole('option', { name: 'data' }));
    fireEvent.keyDown(valuesList, { key: 'ArrowLeft' });
    expect(document.activeElement).toBe(nameOption('team'));
  });

  it('ignores Left in the names column, Right in the values column and other keys', () => {
    const { namesList, nameOption, getByRole } = renderOpen();
    nameOption('Platform').focus();
    fireEvent.keyDown(namesList, { key: 'ArrowLeft' });
    fireEvent.keyDown(namesList, { key: 'a' });
    expect(document.activeElement).toBe(nameOption('Platform'));
    const valuesList = getByRole('listbox', { name: 'Platform values' });
    const any = getByRole('option', { name: 'Any Platform' });
    any.focus();
    fireEvent.keyDown(valuesList, { key: 'ArrowRight' });
    expect(document.activeElement).toBe(any);
  });

  it('skips a disabled value', () => {
    const full = Object.fromEntries(
      Array.from({ length: MAX_TAG_FILTERS }, (_, i) => [`n${i}`, 'x']),
    );
    const { getByRole } = render(() => (
      <TagFilter options={[{ name: 'zz', values: ['a'] }]} tagFilters={full} onChange={vi.fn()} />
    ));
    open(getByRole);
    fireEvent.click(getByRole('option', { name: 'zz' }));
    const valuesList = getByRole('listbox', { name: 'zz values' });
    const any = getByRole('option', { name: 'Any zz' });
    any.focus();
    fireEvent.keyDown(valuesList, { key: 'ArrowDown' });
    expect(document.activeElement).toBe(any);
  });

  it('closes on Escape and gives the focus back to the trigger', () => {
    const { getByRole, queryByRole, nameOption } = renderOpen();
    nameOption('team').focus();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(getByRole('button', { name: /Filter by tags/ }));
  });
});

describe('tagFilterOptionsFrom', () => {
  it('maps GET /tags to names with their values', () => {
    expect(
      tagFilterOptionsFrom([{ name: 'team', values: [{ value: 'growth' }, { value: 'data' }] }]),
    ).toEqual([{ name: 'team', values: ['growth', 'data'] }]);
  });

  it('answers no option when the list is missing or not an array', () => {
    expect(tagFilterOptionsFrom(null)).toEqual([]);
    expect(tagFilterOptionsFrom(undefined)).toEqual([]);
  });
});

describe('TagsCell', () => {
  const row = (tags?: Record<string, string>) =>
    ({ id: 'r1', timestamp: '2026-06-04T10:00:00Z', tags }) as unknown as MessageRow;

  it('shows the tags of the request key as chips', () => {
    const { container } = render(() => (
      <table>
        <tbody>
          <tr>{TagsCell(row({ team: 'growth' }))}</tr>
        </tbody>
      </table>
    ));
    expect(container.querySelector('.msg-tags-cell .tag-chip')?.textContent).toBe('team: growth');
    // The row's click handler skips links, so the chip opens the tag page.
    expect(container.querySelector('.msg-tags-cell a.tag-chip')?.getAttribute('href')).toBe(
      '/tags/team/growth',
    );
  });

  it('shows a dash when the key has no tag', () => {
    const { container } = render(() => (
      <table>
        <tbody>
          <tr>{TagsCell(row())}</tr>
        </tbody>
      </table>
    ));
    expect(container.querySelector('.msg-tags-cell')?.textContent).toBe('\u2014');
  });
});
