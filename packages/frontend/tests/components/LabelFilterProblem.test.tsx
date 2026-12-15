import { describe, it, expect, vi } from 'vitest';
import { fireEvent, render } from '@solidjs/testing-library';
import LabelFilterProblem from '../../src/components/LabelFilterProblem';

describe('LabelFilterProblem', () => {
  it('shows the sentence and clears the label filters', () => {
    const onClear = vi.fn();
    const { getByRole, getByText } = render(() => (
      <LabelFilterProblem message="The label name has uppercase letters." onClear={onClear} />
    ));
    expect(getByRole('alert').textContent).toContain('The label name has uppercase letters.');
    fireEvent.click(getByText('Clear label filters'));
    expect(onClear).toHaveBeenCalledTimes(1);
  });
});
