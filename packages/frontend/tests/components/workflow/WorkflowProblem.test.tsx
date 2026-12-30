import { describe, expect, it } from 'vitest';
import { render, screen } from '@solidjs/testing-library';
import WorkflowProblem from '../../../src/components/workflow/WorkflowProblem';

const PROBLEM = 'Its saved steps can no longer be read.';

describe('WorkflowProblem', () => {
  it('shows nothing when the saved steps have no problem', () => {
    const { container } = render(() => <WorkflowProblem />);
    expect(container.textContent).toBe('');
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('says why the saved steps cannot run, and that every request is refused meanwhile', () => {
    render(() => <WorkflowProblem problem={PROBLEM} />);
    const alert = screen.getByRole('alert');
    expect(alert.textContent).toContain('The saved steps cannot run.');
    expect(alert.textContent).toContain(PROBLEM);
    expect(alert.textContent).toContain('every request of this key is refused');
    expect(alert.textContent).toContain('or the routing is reset');
  });
});
