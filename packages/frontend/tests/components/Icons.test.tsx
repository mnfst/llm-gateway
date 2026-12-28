import { describe, it, expect } from 'vitest';
import { render } from '@solidjs/testing-library';
import { createSignal } from 'solid-js';
import {
  CheckIcon,
  CloseIcon,
  DotIcon,
  ExternalLinkIcon,
  EyeIcon,
  KebabIcon,
  PencilIcon,
  PlusIcon,
  TrashIcon,
} from '../../src/components/icons';

describe('shared icons', () => {
  it.each([
    ['CheckIcon', CheckIcon],
    ['CloseIcon', CloseIcon],
    ['DotIcon', DotIcon],
    ['ExternalLinkIcon', ExternalLinkIcon],
    ['KebabIcon', KebabIcon],
    ['PencilIcon', PencilIcon],
    ['PlusIcon', PlusIcon],
    ['TrashIcon', TrashIcon],
  ])('draws %s at 16px unless a size is given, hidden from screen readers', (_name, Icon) => {
    const { container } = render(() => (
      <>
        <Icon />
        <Icon size={12} />
      </>
    ));
    const svgs = [...container.querySelectorAll('svg')];
    expect(svgs.map((svg) => svg.getAttribute('width'))).toEqual(['16', '12']);
    expect(svgs.map((svg) => svg.getAttribute('height'))).toEqual(['16', '12']);
    for (const svg of svgs) {
      expect(svg.getAttribute('aria-hidden')).toBe('true');
      expect(svg.childElementCount).toBeGreaterThan(0);
    }
  });

  it('takes a stroke width on the close icon', () => {
    const { container } = render(() => (
      <>
        <CloseIcon />
        <CloseIcon strokeWidth={2.5} />
      </>
    ));
    const widths = [...container.querySelectorAll('svg')].map((svg) =>
      svg.getAttribute('stroke-width'),
    );
    expect(widths).toEqual(['2', '2.5']);
  });

  it('crosses the eye out once the secret is shown', () => {
    const [open, setOpen] = createSignal(false);
    const { container } = render(() => <EyeIcon open={open()} />);
    expect(container.querySelector('circle')).not.toBeNull();
    setOpen(true);
    expect(container.querySelector('circle')).toBeNull();
    expect(container.querySelector('path[d="m2 2 20 20"]')).not.toBeNull();
  });
});
