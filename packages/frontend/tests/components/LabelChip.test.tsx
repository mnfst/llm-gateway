import { render } from '@solidjs/testing-library';
import { describe, expect, it } from 'vitest';
import LabelChip, { LabelChips } from '../../src/components/LabelChip';

describe('LabelChip', () => {
  it('prints one label as "name: value"', () => {
    const { container } = render(() => <LabelChip name="team" value="growth" />);
    expect(container.querySelector('.label-chip')?.textContent).toBe('team: growth');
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

  it('renders nothing without labels', () => {
    const { container } = render(() => <LabelChips labels={null} />);
    expect(container.innerHTML).toBe('');
  });
});
