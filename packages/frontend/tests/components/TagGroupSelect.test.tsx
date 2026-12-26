import { describe, it, expect, vi } from 'vitest';
import { render, fireEvent } from '@solidjs/testing-library';
import { createSignal } from 'solid-js';
import TagGroupSelect from '../../src/components/TagGroupSelect';

const trigger = (root: HTMLElement) =>
  root.querySelector('.custom-select__trigger') as HTMLButtonElement;
const options = (root: HTMLElement) =>
  [...root.querySelectorAll('[role="option"]')].map((o) => o.textContent);

describe('TagGroupSelect', () => {
  it('renders nothing for an account without tag names', () => {
    const { container } = render(() => (
      <TagGroupSelect names={[]} active={null} onSelect={vi.fn()} />
    ));
    expect(container.innerHTML).toBe('');
  });

  it('reads "By tag" and lists the names when no tag grouping is on', () => {
    const { container } = render(() => (
      <TagGroupSelect names={['env', 'project', 'team']} active={null} onSelect={vi.fn()} />
    ));
    const wrapper = container.querySelector('.tag-group-select')!;
    expect(wrapper.classList.contains('tag-group-select--active')).toBe(false);
    expect(trigger(container).textContent).toBe('By tag');
    expect(trigger(container).getAttribute('aria-label')).toBe('Group by tag: By tag');
    fireEvent.click(trigger(container));
    expect(options(container)).toEqual(['env', 'project', 'team']);
  });

  it('picks a name, then shows it as the active grouping', () => {
    const onSelect = vi.fn();
    const [active, setActive] = createSignal<string | null>(null);
    const { container } = render(() => (
      <TagGroupSelect
        names={['env', 'team']}
        active={active()}
        onSelect={(name) => {
          onSelect(name);
          setActive(name);
        }}
      />
    ));
    fireEvent.click(trigger(container));
    fireEvent.click(container.querySelectorAll('[role="option"]')[1]!);
    expect(onSelect).toHaveBeenCalledWith('team');
    expect(container.querySelector('[role="option"]')).toBeNull();
    expect(trigger(container).textContent).toBe('By team');
    expect(trigger(container).getAttribute('aria-label')).toBe('Group by tag: By team');
    expect(container.querySelector('.tag-group-select--active')).not.toBeNull();
    fireEvent.click(trigger(container));
    const selected = container.querySelector('[aria-selected="true"]');
    expect(selected?.textContent).toBe('team');
  });
});
