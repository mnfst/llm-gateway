import { describe, it, expect, vi } from 'vitest';
import { createSignal } from 'solid-js';
import { fireEvent, render } from '@solidjs/testing-library';
import { MAX_TAG_FILTERS, type TagFilters } from 'manifest-shared';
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

  it('marks a name capped when GET /tags counts more values than it lists', () => {
    expect(
      tagFilterOptionsFrom([
        { name: 'user', value_count: 250, values: [{ value: 'ada' }] },
        { name: 'team', value_count: 1, values: [{ value: 'data' }] },
      ]),
    ).toEqual([
      { name: 'user', values: ['ada'], capped: true },
      { name: 'team', values: ['data'], capped: false },
    ]);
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
