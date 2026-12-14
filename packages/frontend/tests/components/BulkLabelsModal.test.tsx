import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@solidjs/testing-library';

const mockBulk = vi.fn();
const mockGetLabels = vi.fn();
vi.mock('../../src/services/api.js', () => ({
  bulkUpdateLabels: (...args: unknown[]) => mockBulk(...args),
  getLabels: (...args: unknown[]) => mockGetLabels(...args),
}));

const mockToastSuccess = vi.fn();
vi.mock('../../src/services/toast-store.js', () => ({
  toast: { success: (...args: unknown[]) => mockToastSuccess(...args), error: vi.fn() },
}));

import BulkLabelsModal from '../../src/components/BulkLabelsModal';

const nameInput = () =>
  document.querySelector('input[aria-label="Label name"]') as HTMLInputElement;
const valueInput = () =>
  document.querySelector('input[aria-label="Label value"]') as HTMLInputElement;
const submit = (text: string) =>
  screen
    .getAllByText(text)
    .find((el) => el.closest('.modal-card__footer'))!
    .closest('button') as HTMLButtonElement;

const renderModal = (mode: 'add' | 'remove', agents = ['demo-agent', 'labelled']) => {
  const onClose = vi.fn();
  const onDone = vi.fn();
  const result = render(() => (
    <BulkLabelsModal mode={mode} agents={agents} onClose={onClose} onDone={onDone} />
  ));
  return { ...result, onClose, onDone };
};

describe('BulkLabelsModal', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetLabels.mockResolvedValue([]);
    mockBulk.mockResolvedValue({ updated: 2, changed: 2 });
  });

  it('adds one label to every selected key', async () => {
    const { onDone } = renderModal('add');
    expect(document.body.textContent).toContain('Set this label on 2 keys.');
    expect(submit('Add label').disabled).toBe(true);
    fireEvent.input(nameInput(), { target: { value: 'Team' } });
    expect(nameInput().value).toBe('team');
    fireEvent.input(valueInput(), { target: { value: 'data' } });
    fireEvent.click(submit('Add label'));
    await waitFor(() =>
      expect(mockBulk).toHaveBeenCalledWith({
        agents: ['demo-agent', 'labelled'],
        set: { team: 'data' },
      }),
    );
    await waitFor(() => expect(onDone).toHaveBeenCalled());
    expect(mockToastSuccess).toHaveBeenCalledWith('team: data added to 2 keys');
  });

  it('removes one label name from every selected key, with singular wording', async () => {
    mockBulk.mockResolvedValueOnce({ updated: 1, changed: 1 });
    const { onDone } = renderModal('remove', ['demo-agent']);
    expect(document.body.textContent).toContain('Remove this label from 1 key.');
    expect(submit('Remove label').disabled).toBe(true);
    fireEvent.input(nameInput(), { target: { value: 'TEAM' } });
    fireEvent.click(submit('Remove label'));
    await waitFor(() =>
      expect(mockBulk).toHaveBeenCalledWith({ agents: ['demo-agent'], unset: ['team'] }),
    );
    await waitFor(() => expect(onDone).toHaveBeenCalled());
    expect(mockToastSuccess).toHaveBeenCalledWith('Label "team" removed from 1 key');
  });

  it('counts only the keys that actually changed', async () => {
    mockBulk.mockResolvedValueOnce({ updated: 2, changed: 0 });
    const removal = renderModal('remove');
    fireEvent.input(nameInput(), { target: { value: 'client' } });
    fireEvent.click(submit('Remove label'));
    await waitFor(() => expect(removal.onDone).toHaveBeenCalled());
    expect(mockToastSuccess).toHaveBeenLastCalledWith('No selected key had the label "client"');
    removal.unmount();

    mockBulk.mockResolvedValueOnce({ updated: 2, changed: 0 });
    const noop = renderModal('add');
    fireEvent.input(nameInput(), { target: { value: 'team' } });
    fireEvent.input(valueInput(), { target: { value: 'data' } });
    fireEvent.click(submit('Add label'));
    await waitFor(() => expect(noop.onDone).toHaveBeenCalled());
    expect(mockToastSuccess).toHaveBeenLastCalledWith('Every selected key already had team: data');
    noop.unmount();

    mockBulk.mockResolvedValueOnce({ updated: 2, changed: 1 });
    const partial = renderModal('remove');
    fireEvent.input(nameInput(), { target: { value: 'team' } });
    fireEvent.click(submit('Remove label'));
    await waitFor(() => expect(partial.onDone).toHaveBeenCalled());
    expect(mockToastSuccess).toHaveBeenLastCalledWith('Label "team" removed from 1 key');
  });

  it('refuses an invalid name to remove', () => {
    renderModal('remove');
    fireEvent.input(nameInput(), { target: { value: 'my team' } });
    expect(document.body.textContent).toContain('The label name "my team" contains a space.');
    expect(submit('Remove label').disabled).toBe(true);
  });

  it('shows the error that names the key, and keeps the dialog open', async () => {
    mockBulk.mockRejectedValue(
      new Error('Key "full" would hold 11 labels. A key holds at most 10.'),
    );
    const { onDone } = renderModal('add', ['full', 'other']);
    fireEvent.input(nameInput(), { target: { value: 'extra' } });
    fireEvent.input(valueInput(), { target: { value: 'x' } });
    fireEvent.click(submit('Add label'));
    await waitFor(() =>
      expect(screen.getByRole('alert').textContent).toBe(
        'Key "full" would hold 11 labels. A key holds at most 10.',
      ),
    );
    expect(onDone).not.toHaveBeenCalled();
  });

  it('shows a non-Error rejection as text', async () => {
    mockBulk.mockRejectedValue('boom');
    renderModal('remove');
    fireEvent.input(nameInput(), { target: { value: 'team' } });
    fireEvent.click(submit('Remove label'));
    await waitFor(() => expect(screen.getByRole('alert').textContent).toBe('boom'));
  });

  it('submits on Enter and closes on Escape, Cancel or the overlay', async () => {
    const { container, onClose } = renderModal('remove');
    fireEvent.input(nameInput(), { target: { value: 'team' } });
    fireEvent.keyDown(nameInput(), { key: 'Enter' });
    await waitFor(() => expect(mockBulk).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(nameInput().disabled).toBe(false));
    // The first Escape closes the suggestion menu only; the second closes the dialog.
    fireEvent.focus(nameInput());
    fireEvent.keyDown(nameInput(), { key: 'Escape' });
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.keyDown(nameInput(), { key: 'Escape' });
    fireEvent.click(screen.getByText('Cancel'));
    fireEvent.click(container.querySelector('.modal-card')!);
    expect(onClose).toHaveBeenCalledTimes(2);
    fireEvent.click(container.querySelector('.modal-overlay')!);
    expect(onClose).toHaveBeenCalledTimes(3);
  });

  it('does nothing on Enter while the form is incomplete', () => {
    renderModal('add');
    fireEvent.keyDown(nameInput(), { key: 'Enter' });
    expect(mockBulk).not.toHaveBeenCalled();
  });
});
