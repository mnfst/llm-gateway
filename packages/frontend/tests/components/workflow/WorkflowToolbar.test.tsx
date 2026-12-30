import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@solidjs/testing-library';
import { WORKFLOW_TEMPLATES, type WorkflowIssue, type WorkflowWarning } from 'manifest-shared';
import WorkflowToolbar from '../../../src/components/workflow/WorkflowToolbar';

const actions = {
  onSave: vi.fn(),
  onSaveAndEnable: vi.fn(),
  onDiscard: vi.fn(),
  onToggle: vi.fn(),
  onTemplate: vi.fn(),
  onIssue: vi.fn(),
  onWarning: vi.fn(),
};
interface State {
  enabled?: boolean;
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
      enabled={state.enabled ?? false}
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
const toggle = () =>
  screen.getByRole('switch', {
    name: 'Run the saved workflow on every request',
  }) as HTMLButtonElement;
const button = (name: string | RegExp) => screen.getByRole('button', { name }) as HTMLButtonElement;

beforeEach(() => vi.clearAllMocks());

describe('WorkflowToolbar: the switch', () => {
  it('says requests use routing only while the workflow is off', () => {
    mount();
    expect(toggle().getAttribute('aria-checked')).toBe('false');
    expect(screen.getByText('Off: requests use routing only')).toBeDefined();
    expect(screen.queryByText('Unsaved changes')).toBeNull();
    fireEvent.click(toggle());
    expect(actions.onToggle).toHaveBeenCalledTimes(1);
  });

  it('says every request goes through a workflow that is on', () => {
    mount({ enabled: true });
    expect(toggle().getAttribute('aria-checked')).toBe('true');
    expect(toggle().className).toContain('settings-switch--on');
    expect(screen.getByText('On: every request goes through it')).toBeDefined();
  });

  // Good test: the switch stands for the saved workflow, never for the changes on the canvas.
  it('says requests go through the saved version while changes are not saved', () => {
    mount({ enabled: true, dirty: true });
    expect(screen.getByText('On: requests go through the saved version')).toBeDefined();
    expect(screen.getByText('Unsaved changes')).toBeDefined();
  });

  it.each([{ saving: true }, { loading: true }])('cannot be moved while %o', (state) => {
    mount(state);
    expect(toggle().disabled).toBe(true);
  });
});

describe('WorkflowToolbar: saving', () => {
  it('has nothing to save, discard or switch on while nothing changed', () => {
    mount();
    expect(button('Save').disabled).toBe(true);
    expect(button('Save').className).toContain('btn--outline');
    expect(screen.queryByRole('button', { name: 'Discard' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Save and switch on' })).toBeNull();
  });

  it('saves the changes of a workflow that is on, which stays on', () => {
    mount({ enabled: true, dirty: true });
    expect(button('Save').className).toContain('btn--primary');
    expect(screen.queryByRole('button', { name: 'Save and switch on' })).toBeNull();
    fireEvent.click(button('Save'));
    expect(actions.onSave).toHaveBeenCalledTimes(1);
    fireEvent.click(button('Discard'));
    expect(actions.onDiscard).toHaveBeenCalledTimes(1);
  });

  it('offers to save and switch on in one go while the workflow is off', () => {
    mount({ dirty: true });
    expect(button('Save').className).toContain('btn--outline');
    expect(button('Save').disabled).toBe(false);
    fireEvent.click(button('Save and switch on'));
    expect(actions.onSaveAndEnable).toHaveBeenCalledTimes(1);
    expect(actions.onSave).not.toHaveBeenCalled();
  });

  it('has nothing to go back to for a workflow that was never saved', () => {
    mount({ dirty: true, saved: false });
    expect(screen.queryByRole('button', { name: 'Discard' })).toBeNull();
  });

  it('waits while a save is on its way', () => {
    mount({ dirty: true, saving: true });
    expect(button('Saving…').disabled).toBe(true);
    expect(button('Save and switch on').disabled).toBe(true);
    expect(button('Templates').disabled).toBe(true);
  });

  it('saves nothing while the workflow of the key is on its way', () => {
    mount({ dirty: true, loading: true });
    expect(button('Save').disabled).toBe(true);
    expect(button('Templates').disabled).toBe(true);
  });
});

describe('WorkflowToolbar: templates', () => {
  it('lists the templates in a menu that says a template replaces the canvas', () => {
    mount();
    expect(button('Templates').getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(button('Templates'));
    expect(button('Templates').getAttribute('aria-expanded')).toBe('true');
    const menu = screen.getByRole('menu', { name: 'Start from a template' });
    expect(menu.textContent).toContain(
      'A template replaces the steps on the canvas. Nothing is saved until you save.',
    );
    const items = screen.getAllByRole('menuitem');
    expect(items).toHaveLength(WORKFLOW_TEMPLATES.length);
    expect(document.activeElement).toBe(items[0]);
    fireEvent.keyDown(menu, { key: 'ArrowDown' });
    expect(document.activeElement).toBe(items[1]);
  });

  it('applies the template that is picked, and closes', () => {
    mount();
    fireEvent.click(button('Templates'));
    fireEvent.click(screen.getAllByRole('menuitem')[1]!);
    expect(actions.onTemplate).toHaveBeenCalledExactlyOnceWith(WORKFLOW_TEMPLATES[1]!.id);
    expect(screen.queryByRole('menu')).toBeNull();
  });

  it('closes on Escape, on a click outside and on its button, and picks nothing', () => {
    mount();
    button('Templates').focus();
    fireEvent.click(button('Templates'));
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('menu')).toBeNull();
    expect(document.activeElement).toBe(button('Templates'));
    fireEvent.click(button('Templates'));
    fireEvent.pointerDown(screen.getByRole('menu'));
    expect(screen.getByRole('menu')).toBeDefined();
    fireEvent.pointerDown(document.body);
    expect(screen.queryByRole('menu')).toBeNull();
    fireEvent.click(button('Templates'));
    fireEvent.click(button('Templates'));
    expect(screen.queryByRole('menu')).toBeNull();
    expect(actions.onTemplate).not.toHaveBeenCalled();
  });
});

describe('WorkflowToolbar: what is left to finish', () => {
  it('shows no bar for a workflow with nothing to finish and nothing to look at', () => {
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
    fireEvent.click(button('Nothing restores'));
    expect(actions.onWarning).toHaveBeenCalledExactlyOnceWith('mask');
  });
});
