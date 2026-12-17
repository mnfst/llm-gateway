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

  describe('max', () => {
    const tags = { team: 'data', project: 'manifest', client: 'acme', env: 'prod', user: 'maya' };
    const texts = (root: HTMLElement) =>
      Array.from(root.querySelectorAll('.tag-chip')).map((c) => c.textContent);

    it('prints the first chips by name and a "+N" chip listing the rest', () => {
      const { container } = render(() => <TagChips tags={tags} max={3} />);
      expect(texts(container)).toEqual(['client: acme', 'env: prod', 'project: manifest', '+2']);
      const more = container.querySelector('.tag-chip--more') as HTMLElement;
      expect(more.tagName).toBe('SPAN');
      expect(more.getAttribute('href')).toBeNull();
      expect(more.getAttribute('title')).toBe('team: data, user: maya');
      expect(more.getAttribute('aria-label')).toBe('2 more: team: data, user: maya');
    });

    it('prints every chip and no "+N" when there are fewer tags than max', () => {
      const { container } = render(() => <TagChips tags={{ team: 'data', env: 'prod' }} max={3} />);
      expect(texts(container)).toEqual(['env: prod', 'team: data']);
      expect(container.querySelector('.tag-chip--more')).toBeNull();
    });

    it('prints no "+N" when the count equals max', () => {
      const { container } = render(() => (
        <TagChips tags={{ team: 'data', env: 'prod', user: 'maya' }} max={3} />
      ));
      expect(container.querySelector('.tag-chip--more')).toBeNull();
    });

    it('prints every chip without max', () => {
      const { container } = render(() => <TagChips tags={tags} />);
      expect(texts(container)).toHaveLength(5);
      expect(container.querySelector('.tag-chip--more')).toBeNull();
    });
  });

  it('renders nothing without tags', () => {
    const { container } = render(() => <TagChips tags={null} />);
    expect(container.innerHTML).toBe('');
  });
});
