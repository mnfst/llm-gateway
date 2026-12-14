import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@solidjs/testing-library';
import ModelChecklist from '../../src/components/ModelChecklist';

const items = [{ id: 'a:free' }, { id: 'b' }, { id: 'c:free' }];

describe('ModelChecklist', () => {
  it('bulk-selects only the filtered models and confirms in list order', () => {
    const onConfirm = vi.fn();
    render(() => <ModelChecklist items={items} onConfirm={onConfirm} onCancel={vi.fn()} />);

    fireEvent.input(screen.getByLabelText('Search models'), { target: { value: ':FREE' } });
    expect(screen.queryByText('b')).toBeNull();
    fireEvent.click(screen.getByText('Select all'));
    fireEvent.click(screen.getByRole('button', { name: 'Add 2 model(s)' }));

    expect(onConfirm).toHaveBeenCalledWith(['a:free', 'c:free']);
  });

  it('shows a no-match message and disables bulk buttons', () => {
    render(() => <ModelChecklist items={items} onConfirm={vi.fn()} onCancel={vi.fn()} />);
    fireEvent.input(screen.getByLabelText('Search models'), { target: { value: 'zzz' } });

    expect(screen.getByText('No models match "zzz"')).toBeDefined();
    expect((screen.getByText('Select all') as HTMLButtonElement).disabled).toBe(true);
  });

  it('supports a custom label, empty confirm, New badges and cancel', () => {
    const onConfirm = vi.fn();
    const onCancel = vi.fn();
    render(() => (
      <ModelChecklist
        items={[{ id: 'only' }]}
        initialSelected={['only']}
        newIds={new Set(['only'])}
        allowEmpty
        confirmLabel={(n) => `Save ${n}`}
        onConfirm={onConfirm}
        onCancel={onCancel}
      />
    ));

    expect(screen.getByText('1 model found')).toBeDefined();
    expect(screen.getByText('New')).toBeDefined();
    fireEvent.click(screen.getByText('Deselect all'));
    fireEvent.click(screen.getByRole('button', { name: 'Save 0' }));
    expect(onConfirm).toHaveBeenCalledWith([]);
    fireEvent.click(screen.getByText('Cancel'));
    expect(onCancel).toHaveBeenCalled();
  });
});
