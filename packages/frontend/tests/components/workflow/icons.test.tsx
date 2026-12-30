import { describe, expect, it } from 'vitest';
import { render } from '@solidjs/testing-library';
import * as icons from '../../../src/components/workflow/icons';

describe('workflow icons', () => {
  it.each(Object.entries(icons))('%s draws on a 24px grid, in the given size', (_name, Icon) => {
    const { container } = render(() => (
      <>
        <Icon />
        <Icon size={22} />
      </>
    ));
    const [byDefault, sized] = [...container.querySelectorAll('svg')];
    expect(byDefault!.getAttribute('width')).toBe('16');
    expect(sized!.getAttribute('height')).toBe('22');
    expect(sized!.getAttribute('viewBox')).toBe('0 0 24 24');
    expect(sized!.getAttribute('aria-hidden')).toBe('true');
    expect(sized!.children.length).toBeGreaterThan(0);
  });

  it('has an icon for the Decision step', () => {
    expect(icons.IconDecision).toBeTypeOf('function');
  });
});
