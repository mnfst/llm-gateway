import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@solidjs/testing-library';
import type { WorkflowIssue, WorkflowWarning } from 'manifest-shared';
import WorkflowToolbar from '../../../src/components/workflow/WorkflowToolbar';

const actions = {
  onSave: vi.fn(),
  onDiscard: vi.fn(),
  onReset: vi.fn(),
  onIssue: vi.fn(),
  onWarning: vi.fn(),
};
interface State {
  dirty?: boolean;
  saved?: boolean;
  saving?: boolean;
  loading?: boolean;
  issues?: WorkflowIssue[];
  warnings?: WorkflowWarning[];
}
const mount = (state: State = {}) =>
  render(() => (
    <WorkflowToolbar
      dirty={state.dirty ?? false}
      saved={state.saved ?? true}
      saving={state.saving ?? false}
      loading={state.loading ?? false}
      issues={state.issues ?? []}
      warnings={state.warnings ?? []}
      {...actions}
    />
  ));
const issue = (n: number): WorkflowIssue => ({
  nodeId: `step-${n}`,
  port: null,
  code: 'missing_guardrail',
  message: `Issue ${n}`,
});
const button = (name: string | RegExp) => screen.getByRole('button', { name }) as HTMLButtonElement;
const status = () => document.querySelector('.wf-toolbar__left')!;

beforeEach(() => vi.clearAllMocks());

describe('WorkflowToolbar: what is true now', () => {
  it('has no switch and no templates: saved steps always apply', () => {
    mount();
    expect(screen.queryByRole('switch')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Templates' })).toBeNull();
  });

  it('says that nothing is saved yet, and how requests are routed meanwhile', () => {
    mount({ saved: false });
    expect(status().textContent).toBe(
      'Nothing saved yet: this is how the requests of this key are routed today.',
    );
    expect(status().querySelector('.wf-status--on')).toBeNull();
  });

  it('says the requests follow the saved steps', () => {
    mount();
    expect(status().textContent).toBe('Saved: every request of this key follows these steps.');
    expect(status().querySelector('.wf-status--on')).not.toBeNull();
    expect(screen.queryByText('Unsaved changes')).toBeNull();
  });

  // The status stands for what requests do now, never for the changes on the canvas.
  it('says the changes on the canvas are not live until they are saved', () => {
    mount({ dirty: true });
    expect(status().textContent).toContain('Requests follow the saved steps until you save.');
    expect(screen.getByText('Unsaved changes')).toBeDefined();
    expect(status().querySelector('.wf-status--on')).toBeNull();
  });

  it('says the first changes of a key apply to nothing yet', () => {
    mount({ dirty: true, saved: false });
    expect(status().textContent).toContain(
      'Nothing is saved yet: requests use the routes of this key as before.',
    );
  });

  it('counts what is left to finish before the steps can be saved', () => {
    mount({ dirty: true, issues: [issue(1)] });
    expect(status().textContent).toContain('1 thing to finish before you can save');
    mount({ dirty: true, issues: [issue(1), issue(2)] });
    expect(document.body.textContent).toContain('2 things to finish before you can save');
  });
});

describe('WorkflowToolbar: saving', () => {
  it('has nothing to save or discard while nothing changed', () => {
    mount();
    expect(button('Save').disabled).toBe(true);
    expect(button('Save').className).toContain('btn--outline');
    expect(screen.queryByRole('button', { name: 'Discard' })).toBeNull();
  });

  it('saves the changes, or discards them', () => {
    mount({ dirty: true });
    expect(button('Save').disabled).toBe(false);
    expect(button('Save').className).toContain('btn--primary');
    fireEvent.click(button('Save'));
    expect(actions.onSave).toHaveBeenCalledTimes(1);
    fireEvent.click(button('Discard'));
    expect(actions.onDiscard).toHaveBeenCalledTimes(1);
  });

  it('discards the first changes of a key too: the canvas goes back to its routes', () => {
    mount({ dirty: true, saved: false });
    fireEvent.click(button('Discard'));
    expect(actions.onDiscard).toHaveBeenCalledTimes(1);
  });

  it('saves nothing while something is left to finish', () => {
    mount({ dirty: true, issues: [issue(1)] });
    expect(button('Save').disabled).toBe(true);
    expect(button('Save').className).toContain('btn--outline');
  });

  it('waits while a save is on its way', () => {
    mount({ dirty: true, saving: true });
    expect(button('Saving…').disabled).toBe(true);
    expect(button('Reset').disabled).toBe(true);
  });

  it('saves nothing while the steps of the key are on their way', () => {
    mount({ dirty: true, loading: true });
    expect(button('Save').disabled).toBe(true);
    expect(button('Reset').disabled).toBe(true);
  });
});

describe('WorkflowToolbar: reset', () => {
  it('has nothing to reset while nothing is saved', () => {
    mount({ saved: false, dirty: true });
    expect(screen.queryByRole('button', { name: 'Reset' })).toBeNull();
  });

  it('asks first, and says what is deleted and what is kept', () => {
    mount();
    fireEvent.click(button('Reset'));
    const dialog = screen.getByRole('alertdialog', { name: 'Reset the routing of this key?' });
    expect(dialog.textContent).toContain('The saved steps are deleted.');
    expect(dialog.textContent).toContain('The routes, their models and their fallbacks are kept.');
    expect(actions.onReset).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(actions.onReset).not.toHaveBeenCalled();
  });

  it('resets once it is confirmed', () => {
    mount();
    fireEvent.click(button('Reset'));
    const dialog = screen.getByRole('alertdialog');
    fireEvent.click(dialog.querySelector<HTMLButtonElement>('.btn--danger')!);
    expect(actions.onReset).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('alertdialog')).toBeNull();
  });
});

describe('WorkflowToolbar: what is left to finish', () => {
  it('shows no bar when there is nothing to finish and nothing to look at', () => {
    mount();
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('lists what must be finished, and opens where each is fixed', () => {
    mount({ issues: [issue(1), issue(2)] });
    expect(screen.getByRole('status').textContent).toContain('To finish:');
    expect(screen.queryByRole('button', { name: /more/ })).toBeNull();
    fireEvent.click(button('Issue 2'));
    expect(actions.onIssue).toHaveBeenCalledExactlyOnceWith(issue(2));
  });

  it('shows the first three, and the others on demand', () => {
    mount({ issues: [1, 2, 3, 4, 5].map(issue) });
    expect(screen.queryByRole('button', { name: 'Issue 4' })).toBeNull();
    const more = button('+2 more');
    expect(more.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(more);
    fireEvent.click(button('Issue 5'));
    expect(actions.onIssue).toHaveBeenCalledExactlyOnceWith(issue(5));
    expect(button('Show less').getAttribute('aria-expanded')).toBe('true');
    fireEvent.click(button('Show less'));
    expect(screen.queryByRole('button', { name: 'Issue 4' })).toBeNull();
  });

  it('lists apart what is worth a look and keeps nothing from running', () => {
    mount({
      warnings: [{ nodeId: 'mask', code: 'mask_without_restore', message: 'Nothing restores' }],
    });
    const bar = screen.getByRole('status');
    expect(bar.className).toContain('wf-issues--note');
    expect(bar.textContent).toContain('Worth a look:');
    // The note is text; the button next to it shows its step and is described by it.
    expect(screen.queryByRole('button', { name: 'Nothing restores' })).toBeNull();
    const show = button('Show the step');
    expect(document.getElementById(show.getAttribute('aria-describedby')!)!.textContent).toBe(
      'Nothing restores',
    );
    fireEvent.click(show);
    expect(actions.onWarning).toHaveBeenCalledExactlyOnceWith('mask');
  });
});
