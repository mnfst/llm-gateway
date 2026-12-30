import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@solidjs/testing-library';
import WorkflowConfirm from '../../../src/components/workflow/WorkflowConfirm';

const onConfirm = vi.fn();
const onCancel = vi.fn();
const mount = () =>
  render(() => (
    <WorkflowConfirm
      title="Delete the route?"
      description="Its model is deleted with it."
      confirmLabel="Delete route"
      onConfirm={onConfirm}
      onCancel={onCancel}
    />
  ));

beforeEach(() => vi.clearAllMocks());

describe('WorkflowConfirm', () => {
  it('asks in a dialog named and described by what it says', () => {
    mount();
    const dialog = screen.getByRole('alertdialog', { name: 'Delete the route?' });
    expect(dialog.getAttribute('aria-modal')).toBe('true');
    const described = document.getElementById(dialog.getAttribute('aria-describedby')!)!;
    expect(described.textContent).toBe('Its model is deleted with it.');
  });

  it('puts the focus on the button that changes nothing', async () => {
    mount();
    await vi.waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Cancel' })),
    );
  });

  it('goes ahead or not, as told', () => {
    mount();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onCancel).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: 'Delete route' }));
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });

  it('cancels on Escape, without letting what is behind it close too', () => {
    const behind = vi.fn();
    document.addEventListener('keydown', behind);
    mount();
    fireEvent.keyDown(document.body, { key: 'Enter' });
    expect(onCancel).not.toHaveBeenCalled();
    fireEvent.keyDown(document.body, { key: 'Escape' });
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(behind).toHaveBeenCalledTimes(1);
    document.removeEventListener('keydown', behind);
  });

  it('gives two dialogs their own ids, and stops listening once it is closed', () => {
    const first = mount();
    mount();
    const [a, b] = screen.getAllByRole('alertdialog');
    expect(a!.getAttribute('aria-labelledby')).not.toBe(b!.getAttribute('aria-labelledby'));
    first.unmount();
    onCancel.mockClear();
    fireEvent.keyDown(document.body, { key: 'Escape' });
    expect(onCancel).toHaveBeenCalledTimes(1);
  });
});
