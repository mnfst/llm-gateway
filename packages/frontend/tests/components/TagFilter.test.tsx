import { describe, it, expect, vi } from 'vitest';
import { createSignal } from 'solid-js';
import { fireEvent, render } from '@solidjs/testing-library';
import {
  MAX_LISTED_TAG_VALUES,
  MAX_TAG_FILTERS,
  MAX_TAG_FILTER_VALUES,
  type TagFilters,
} from 'manifest-shared';
import TagFilter, { panelRightOffset } from '../../src/components/TagFilter';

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

  it('drops a stale search once the value list no longer needs a search box', () => {
    const [opts, setOpts] = createSignal([
      { name: 'run', values: Array.from({ length: 10 }, (_, i) => `v${i}`) },
    ]);
    const { getByRole, getByLabelText, queryByLabelText, container } = render(() => (
      <TagFilter options={opts()} tagFilters={{}} onChange={vi.fn()} />
    ));
    open(getByRole);
    fireEvent.input(getByLabelText('Search run values'), { target: { value: 'v3' } });
    expect(valueNames(container)).toEqual(['Any run', 'v3']);
    // A refresh shrinks the list under the threshold: the box hides, its query no longer filters.
    setOpts([{ name: 'run', values: ['v1', 'v2'] }]);
    expect(queryByLabelText('Search run values')).toBeNull();
    expect(valueNames(container)).toEqual(['Any run', 'v1', 'v2']);
  });

  it('keeps the panel on screen when the trigger sits near the left edge', () => {
    // Room on the left: the panel hangs from the trigger's right edge.
    expect(panelRightOffset(900, 1200)).toBe(0);
    // A trigger 200px from the left of a 1200px page: shift right by what is missing.
    expect(panelRightOffset(200, 1200)).toBe(200 - 440 - 16);
    // A narrow phone: the panel shrinks to the viewport and keeps its margin.
    expect(panelRightOffset(120, 360)).toBe(120 - (360 - 32) - 16);
    const { getByRole, container } = render(() => (
      <TagFilter options={options} tagFilters={{}} onChange={vi.fn()} />
    ));
    const root = container.querySelector('[data-testid="tag-filter"]') as HTMLElement;
    root.getBoundingClientRect = () => ({ right: 200 }) as DOMRect;
    open(getByRole);
    const panel = container.querySelector('.tag-filter__panel') as HTMLElement;
    expect(panel.style.right).toBe(`${200 - Math.min(440, window.innerWidth - 32) - 16}px`);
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

  it('counts the filters set elsewhere toward the names cap', () => {
    const elsewhere = Object.fromEntries(
      Array.from({ length: MAX_TAG_FILTERS }, (_, i) => [`n${i}`, 'x']),
    );
    const { getByRole } = render(() => (
      <TagFilter
        options={[{ name: 'zz', values: ['a'] }]}
        tagFilters={{}}
        otherFilters={elsewhere}
        onChange={vi.fn()}
      />
    ));
    open(getByRole);
    expect((getByRole('option', { name: 'a' }) as HTMLButtonElement).disabled).toBe(true);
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

describe('TagFilter: a capped value list', () => {
  const many = Array.from({ length: MAX_LISTED_TAG_VALUES }, (_, i) => `user-${i}`);
  const note = (container: HTMLElement) =>
    container.querySelector('.tag-filter__capped')?.textContent ?? null;

  it('says older values exist when GET /tags lists fewer values than the name has', () => {
    const { getByRole, container } = render(() => (
      <TagFilter
        options={[{ name: 'user', values: ['ada', 'bob'], capped: true }]}
        tagFilters={{}}
        onChange={vi.fn()}
      />
    ));
    open(getByRole);
    expect(note(container)).toBe(`Showing the ${MAX_LISTED_TAG_VALUES} most recent values`);
  });

  it('says so for a list without a count that holds the maximum', () => {
    const { getByRole, container } = render(() => (
      <TagFilter options={[{ name: 'user', values: many }]} tagFilters={{}} onChange={vi.fn()} />
    ));
    open(getByRole);
    expect(note(container)).toBe(`Showing the ${MAX_LISTED_TAG_VALUES} most recent values`);
  });

  it('says nothing for a complete list, nor for Platform', () => {
    const { getByRole, container } = render(() => (
      <TagFilter
        options={[
          { name: 'team', values: many, capped: false },
          { name: 'project', values: ['website'] },
        ]}
        platforms={['openclaw']}
        tagFilters={{ ghost: 'x' }}
        onChange={vi.fn()}
      />
    ));
    open(getByRole);
    const names = [...container.querySelectorAll<HTMLElement>('.tag-filter__name')];
    for (const name of names) {
      fireEvent.click(name);
      expect(note(container)).toBeNull();
    }
    expect(names).toHaveLength(4);
  });
});
