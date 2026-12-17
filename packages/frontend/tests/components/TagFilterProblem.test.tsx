import { describe, it, expect, vi } from 'vitest';
import { fireEvent, render } from '@solidjs/testing-library';
import TagFilterProblem from '../../src/components/TagFilterProblem';

describe('TagFilterProblem', () => {
  it('shows the sentence and clears the tag filters', () => {
    const onClear = vi.fn();
    const { getByRole, getByText } = render(() => (
      <TagFilterProblem message="The tag name has uppercase letters." onClear={onClear} />
    ));
    expect(getByRole('alert').textContent).toContain('The tag name has uppercase letters.');
    fireEvent.click(getByText('Clear tag filters'));
    expect(onClear).toHaveBeenCalledTimes(1);
  });
});
