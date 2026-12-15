import { fireEvent, render } from '@solidjs/testing-library';
import { describe, expect, it, vi } from 'vitest';
import LabelChip, { LabelChips } from '../../src/components/LabelChip';

describe('LabelChip', () => {
  it('prints one label as "name: value" and links to its label page', () => {
    const { container } = render(() => <LabelChip name="team" value="growth" />);
    const chip = container.querySelector('a.label-chip');
    expect(chip?.textContent).toBe('team: growth');
    expect(chip?.getAttribute('href')).toBe('/labels/team/growth');
    expect(chip?.getAttribute('title')).toBe('team: growth');
  });

  it('percent-encodes the value in the link', () => {
    const { container } = render(() => <LabelChip name="odd" value="a,b c/d 100%" />);
    expect(container.querySelector('a.label-chip')?.getAttribute('href')).toBe(
      '/labels/odd/a%2Cb%20c%2Fd%20100%25',
    );
  });

  describe('inside another link (onOpen)', () => {
    function renderNested() {
      const onOpen = vi.fn();
      const outerClick = vi.fn();
      const { container } = render(() => (
        <div onClick={outerClick}>
          <LabelChip name="project" value="web site" onOpen={onOpen} />
        </div>
      ));
      const chip = container.querySelector('.label-chip') as HTMLElement;
      return { chip, onOpen, outerClick };
    }

    it('renders a span with the link role, not a nested <a>', () => {
      const { chip } = renderNested();
      expect(chip.tagName).toBe('SPAN');
      expect(chip.getAttribute('role')).toBe('link');
      expect(chip.getAttribute('tabindex')).toBe('0');
      expect(chip.dataset.href).toBe('/labels/project/web%20site');
    });

    it('opens the label page on click and stops the click before the outer link', () => {
      const { chip, onOpen, outerClick } = renderNested();
      const event = new MouseEvent('click', { bubbles: true, cancelable: true });
      chip.dispatchEvent(event);
      expect(onOpen).toHaveBeenCalledWith('/labels/project/web%20site');
      expect(event.defaultPrevented).toBe(true);
      expect(outerClick).not.toHaveBeenCalled();
    });

    it('opens the label page on Enter only', () => {
      const { chip, onOpen } = renderNested();
      fireEvent.keyDown(chip, { key: 'Tab' });
      expect(onOpen).not.toHaveBeenCalled();
      fireEvent.keyDown(chip, { key: 'Enter' });
      expect(onOpen).toHaveBeenCalledWith('/labels/project/web%20site');
    });
  });
});

describe('LabelChips', () => {
  it('sorts the chips by name, whatever order the API returned', () => {
    const { container } = render(() => (
      <LabelChips labels={{ team: 'data', project: 'manifest', client: 'acme' }} class="extra" />
    ));
    const chips = Array.from(container.querySelectorAll('.label-chip')).map((c) => c.textContent);
    expect(chips).toEqual(['client: acme', 'project: manifest', 'team: data']);
    expect(container.querySelector('.label-chips')?.className).toBe('label-chips extra');
  });

  it('passes onOpen to every chip', () => {
    const onOpen = vi.fn();
    const { container } = render(() => (
      <LabelChips labels={{ team: 'data', user: 'maya' }} onOpen={onOpen} />
    ));
    expect(container.querySelectorAll('a.label-chip')).toHaveLength(0);
    (container.querySelectorAll('[role="link"]')[1] as HTMLElement).click();
    expect(onOpen).toHaveBeenCalledWith('/labels/user/maya');
  });

  it('renders nothing without labels', () => {
    const { container } = render(() => <LabelChips labels={null} />);
    expect(container.innerHTML).toBe('');
  });
});
