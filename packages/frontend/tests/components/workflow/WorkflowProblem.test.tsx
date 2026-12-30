import { describe, expect, it } from 'vitest';
import { render, screen } from '@solidjs/testing-library';
import WorkflowProblem from '../../../src/components/workflow/WorkflowProblem';

const PROBLEM = 'Its saved steps can no longer be read.';

describe('WorkflowProblem', () => {
  it('shows nothing for a workflow without a problem', () => {
    const { container } = render(() => <WorkflowProblem enabled={true} />);
    expect(container.textContent).toBe('');
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('says why a workflow that is on cannot run, and that its requests are refused', () => {
    render(() => <WorkflowProblem problem={PROBLEM} enabled={true} />);
    const alert = screen.getByRole('alert');
    expect(alert.textContent).toContain('This workflow cannot run.');
    expect(alert.textContent).toContain(PROBLEM);
    expect(alert.textContent).toContain('Until then, every request of this key is refused.');
  });

  it('says nothing about requests while the workflow is off: they use routing only', () => {
    render(() => <WorkflowProblem problem={PROBLEM} enabled={false} />);
    const alert = screen.getByRole('alert');
    expect(alert.textContent).toContain(PROBLEM);
    expect(alert.textContent).not.toContain('refused');
  });
});
