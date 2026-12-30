import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@solidjs/testing-library';
import { RULE, mocks, resetMocks } from './tag-limits-section.mocks';

vi.mock('../../src/services/api.js', async () =>
  (await import('./tag-limits-section.mocks')).apiMock(),
);
vi.mock('../../src/services/setup-status.js', async () =>
  (await import('./tag-limits-section.mocks')).setupStatusMock(),
);
vi.mock('../../src/services/toast-store.js', async () =>
  (await import('./tag-limits-section.mocks')).toastMock(),
);
vi.mock('../../src/components/LimitRuleModal.js', async () =>
  (await import('./tag-limits-section.mocks')).modalMock(),
);

import TagLimitsSection from '../../src/components/TagLimitsSection';

function renderSection() {
  return render(() => <TagLimitsSection tagName="project" tagValue="website" />);
}

const openRuleMenu = async () => {
  await waitFor(() => expect(screen.getByLabelText('Rule options')).toBeDefined());
  fireEvent.click(screen.getByLabelText('Rule options'));
};

const confirmDelete = () => {
  fireEvent.click(
    document.querySelector('.confirm-modal__confirm-row input[type="checkbox"]') as HTMLElement,
  );
  fireEvent.click(screen.getByText('Delete rule', { selector: 'button' }));
};

describe('TagLimitsSection: rules', () => {
  beforeEach(resetMocks);

  it('creates a tag limit with "Create rule"', async () => {
    renderSection();
    await waitFor(() => expect(screen.getByText('No rules yet')).toBeDefined());
    fireEvent.click(screen.getByRole('button', { name: 'Create rule' }));
    expect(screen.getByTestId('limit-modal').getAttribute('data-open')).toBe('true');
    expect(screen.getByTestId('limit-modal').getAttribute('data-edit')).toBe('false');
    mocks.rules = [RULE];
    fireEvent.click(screen.getByTestId('modal-save'));
    await waitFor(() => expect(mocks.toastSuccess).toHaveBeenCalledWith('Limit created'));
    expect(mocks.createNotificationRule).toHaveBeenCalledWith({
      tag_name: 'project',
      tag_value: 'website',
      metric_type: 'cost',
      threshold: 0.01,
      period: 'month',
      action: 'both',
    });
    await waitFor(() => expect(screen.getByText('$0.01')).toBeDefined());
    expect(screen.getByTestId('limit-modal').getAttribute('data-open')).toBe('false');
    expect(await mocks.saveResult).toBe(true);
  });

  it('keeps the modal open and tells it the save failed, so the form keeps its values', async () => {
    mocks.createFail = true;
    renderSection();
    fireEvent.click(screen.getByRole('button', { name: 'Create rule' }));
    fireEvent.click(screen.getByTestId('modal-save'));
    expect(await mocks.saveResult).toBe(false);
    expect(mocks.toastSuccess).not.toHaveBeenCalled();
    expect(screen.getByTestId('limit-modal').getAttribute('data-open')).toBe('true');
    fireEvent.click(screen.getByTestId('modal-close'));
    expect(screen.getByTestId('limit-modal').getAttribute('data-open')).toBe('false');
  });

  it('closes the modal once saved even when reloading the rules fails', async () => {
    renderSection();
    await waitFor(() => expect(screen.getByText('No rules yet')).toBeDefined());
    fireEvent.click(screen.getByRole('button', { name: 'Create rule' }));
    mocks.rulesFail = true;
    fireEvent.click(screen.getByTestId('modal-save'));
    expect(await mocks.saveResult).toBe(true);
    expect(screen.getByTestId('limit-modal').getAttribute('data-open')).toBe('false');
    await waitFor(() => expect(screen.getByText('Could not load the limits')).toBeDefined());
  });

  it('edits a rule from its menu', async () => {
    mocks.rules = [RULE];
    renderSection();
    await openRuleMenu();
    fireEvent.click(screen.getByText('Edit'));
    expect(screen.getByTestId('limit-modal').getAttribute('data-edit')).toBe('true');
    expect(mocks.modalProps?.editData).toEqual({
      metric_type: 'cost',
      threshold: 0.01,
      period: 'month',
      action: 'both',
    });
    fireEvent.click(screen.getByTestId('modal-save'));
    await waitFor(() => expect(mocks.toastSuccess).toHaveBeenCalledWith('Limit updated'));
    expect(mocks.updateNotificationRule).toHaveBeenCalledWith('r1', {
      metric_type: 'cost',
      threshold: 0.01,
      period: 'month',
      action: 'both',
    });
  });

  it('moves the menu to another rule when its button is clicked', async () => {
    mocks.rules = [RULE, { ...RULE, id: 'r2', threshold: 7 }];
    renderSection();
    await waitFor(() => expect(screen.getAllByLabelText('Rule options')).toHaveLength(2));
    const [first, second] = screen.getAllByLabelText('Rule options');
    fireEvent.click(first!);
    await new Promise((resolve) => setTimeout(resolve));
    fireEvent.click(second!);
    fireEvent.click(screen.getByText('Edit'));
    expect(mocks.modalProps?.editData).toMatchObject({ threshold: 7 });
  });

  it('opens and closes the menu, and closes it on an outside click', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout'] });
    mocks.rules = [RULE];
    renderSection();
    await vi.waitFor(() => expect(screen.getByLabelText('Rule options')).toBeDefined());
    const button = screen.getByLabelText('Rule options');
    fireEvent.click(button);
    expect(screen.getByText('Edit')).toBeDefined();
    fireEvent.click(button);
    expect(screen.queryByText('Edit')).toBeNull();
    fireEvent.click(button);
    vi.runAllTimers();
    fireEvent.click(document.body);
    expect(screen.queryByText('Edit')).toBeNull();
    vi.useRealTimers();
  });

  it('deletes a rule after confirmation, and cancels a delete', async () => {
    mocks.rules = [RULE];
    renderSection();
    await openRuleMenu();
    fireEvent.click(screen.getByText('Delete'));
    fireEvent.click(screen.getByText('Cancel'));
    expect(screen.queryByText('Delete rule', { selector: 'h2' })).toBeNull();

    fireEvent.click(screen.getByLabelText('Rule options'));
    fireEvent.click(screen.getByText('Delete'));
    mocks.rules = [];
    confirmDelete();
    await waitFor(() => expect(mocks.toastSuccess).toHaveBeenCalledWith('Limit deleted'));
    expect(mocks.deleteNotificationRule).toHaveBeenCalledWith('r1');
    await waitFor(() => expect(screen.getByText('No rules yet')).toBeDefined());
  });

  it('confirms a delete even when reloading the rules fails', async () => {
    mocks.rules = [RULE];
    renderSection();
    await openRuleMenu();
    fireEvent.click(screen.getByText('Delete'));
    mocks.rulesFail = true;
    confirmDelete();
    await waitFor(() => expect(mocks.toastSuccess).toHaveBeenCalledWith('Limit deleted'));
    await waitFor(() => expect(screen.queryByText('Delete rule', { selector: 'h2' })).toBeNull());
    await waitFor(() => expect(screen.getByText('Could not load the limits')).toBeDefined());
  });

  it('closes the delete modal when the delete fails', async () => {
    mocks.rules = [RULE];
    mocks.deleteFail = true;
    renderSection();
    await openRuleMenu();
    fireEvent.click(screen.getByText('Delete'));
    confirmDelete();
    await waitFor(() => expect(mocks.deleteNotificationRule).toHaveBeenCalled());
    await waitFor(() => expect(screen.queryByText('Delete rule', { selector: 'h2' })).toBeNull());
    expect(mocks.toastSuccess).not.toHaveBeenCalled();
  });
});
