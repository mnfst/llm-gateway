import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@solidjs/testing-library';
import { createDefaultWorkflow } from 'manifest-shared';
import WorkflowUndoBar from '../../../src/components/workflow/WorkflowUndoBar';

const notice = {
  definition: createDefaultWorkflow(),
  selectedId: null,
  message: '"Mask" was deleted.',
};

describe('WorkflowUndoBar', () => {
  it('shows nothing while there is nothing to take back', () => {
    render(() => <WorkflowUndoBar notice={null} onUndo={vi.fn()} onDismiss={vi.fn()} />);
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('says what the last change did, takes it back or goes away', () => {
    const onUndo = vi.fn();
    const onDismiss = vi.fn();
    render(() => <WorkflowUndoBar notice={notice} onUndo={onUndo} onDismiss={onDismiss} />);
    expect(screen.getByRole('status').textContent).toContain('"Mask" was deleted.');
    // Above the canvas, where a press must not start moving it.
    expect(screen.getByRole('status').className).toContain('wf-overlay');
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
    expect(onUndo).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });
});
