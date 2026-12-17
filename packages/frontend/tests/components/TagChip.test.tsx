import { fireEvent, render } from '@solidjs/testing-library';
import { describe, expect, it, vi } from 'vitest';
import TagChip, { TagChips } from '../../src/components/TagChip';

describe('TagChip', () => {
  it('prints one tag as "name: value" and links to its tag page', () => {
    const { container } = render(() => <TagChip name="team" value="growth" />);
    const chip = container.querySelector('a.tag-chip');
    expect(chip?.textContent).toBe('team: growth');
    expect(chip?.getAttribute('href')).toBe('/tags/team/growth');
    expect(chip?.getAttribute('title')).toBe('team: growth');
  });

  it('percent-encodes the value in the link', () => {
    const { container } = render(() => <TagChip name="odd" value="a,b c/d 100%" />);
    expect(container.querySelector('a.tag-chip')?.getAttribute('href')).toBe(
      '/tags/odd/a%2Cb%20c%2Fd%20100%25',
    );
  });

  describe('inside another link (onOpen)', () => {
    function renderNested() {
      const onOpen = vi.fn();
      const outerClick = vi.fn();
      const { container } = render(() => (
        <div onClick={outerClick}>
          <TagChip name="project" value="web site" onOpen={onOpen} />
        </div>
      ));
      const chip = container.querySelector('.tag-chip') as HTMLElement;
      return { chip, onOpen, outerClick };
    }

    it('renders a span with the link role, not a nested <a>', () => {
      const { chip } = renderNested();
      expect(chip.tagName).toBe('SPAN');
      expect(chip.getAttribute('role')).toBe('link');
      expect(chip.getAttribute('tabindex')).toBe('0');
      expect(chip.dataset.href).toBe('/tags/project/web%20site');
    });

    it('opens the tag page on click and stops the click before the outer link', () => {
      const { chip, onOpen, outerClick } = renderNested();
      const event = new MouseEvent('click', { bubbles: true, cancelable: true });
      chip.dispatchEvent(event);
      expect(onOpen).toHaveBeenCalledWith('/tags/project/web%20site');
      expect(event.defaultPrevented).toBe(true);
      expect(outerClick).not.toHaveBeenCalled();
    });

    it('opens the tag page on Enter only', () => {
      const { chip, onOpen } = renderNested();
      fireEvent.keyDown(chip, { key: 'Tab' });
      expect(onOpen).not.toHaveBeenCalled();
      fireEvent.keyDown(chip, { key: 'Enter' });
      expect(onOpen).toHaveBeenCalledWith('/tags/project/web%20site');
    });
  });
});

describe('TagChips', () => {
  it('sorts the chips by name, whatever order the API returned', () => {
    const { container } = render(() => (
      <TagChips tags={{ team: 'data', project: 'manifest', client: 'acme' }} class="extra" />
    ));
    const chips = Array.from(container.querySelectorAll('.tag-chip')).map((c) => c.textContent);
    expect(chips).toEqual(['client: acme', 'project: manifest', 'team: data']);
    expect(container.querySelector('.tag-chips')?.className).toBe('tag-chips extra');
  });

  it('passes onOpen to every chip', () => {
    const onOpen = vi.fn();
    const { container } = render(() => (
      <TagChips tags={{ team: 'data', user: 'maya' }} onOpen={onOpen} />
    ));
    expect(container.querySelectorAll('a.tag-chip')).toHaveLength(0);
    (container.querySelectorAll('[role="link"]')[1] as HTMLElement).click();
    expect(onOpen).toHaveBeenCalledWith('/tags/user/maya');
  });

  it('renders nothing without tags', () => {
    const { container } = render(() => <TagChips tags={null} />);
    expect(container.innerHTML).toBe('');
  });
});
