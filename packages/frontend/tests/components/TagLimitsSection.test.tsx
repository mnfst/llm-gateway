import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@solidjs/testing-library';

const mocks = vi.hoisted(() => ({
  rules: [] as unknown[],
  logs: [] as unknown[],
  rulesFail: false,
  logsFail: false,
  selfHosted: false,
  emailConfigured: false,
  provider: null as unknown,
  providerFail: false,
  createFail: false,
  deleteFail: false,
  getNotificationRules: vi.fn(),
  getNotificationLogs: vi.fn(),
  createNotificationRule: vi.fn(),
  updateNotificationRule: vi.fn(),
  deleteNotificationRule: vi.fn(),
  modalProps: null as Record<string, unknown> | null,
  toastSuccess: vi.fn(),
}));

vi.mock('../../src/services/api.js', () => ({
  getNotificationRules: (...args: unknown[]) => mocks.getNotificationRules(...args),
  getNotificationLogs: (...args: unknown[]) => mocks.getNotificationLogs(...args),
  createNotificationRule: (...args: unknown[]) => mocks.createNotificationRule(...args),
  updateNotificationRule: (...args: unknown[]) => mocks.updateNotificationRule(...args),
  deleteNotificationRule: (...args: unknown[]) => mocks.deleteNotificationRule(...args),
  getEmailProvider: () =>
    mocks.providerFail ? Promise.reject(new Error('boom')) : Promise.resolve(mocks.provider),
}));
vi.mock('../../src/services/setup-status.js', () => ({
  checkIsSelfHosted: () => Promise.resolve(mocks.selfHosted),
  checkEmailConfigured: () => Promise.resolve(mocks.emailConfigured),
}));
vi.mock('../../src/services/toast-store.js', () => ({
  toast: { success: (...args: unknown[]) => mocks.toastSuccess(...args), error: vi.fn() },
}));
vi.mock('../../src/components/LimitRuleModal.js', () => ({
  default: (props: Record<string, unknown>) => {
    mocks.modalProps = props;
    return (
      <div
        data-testid="limit-modal"
        data-open={String(props.open)}
        data-edit={String(!!props.editData)}
        data-has-provider={String(props.hasProvider)}
      >
        <button
          data-testid="modal-save"
          onClick={() =>
            (props.onSave as (data: unknown) => void)({
              metric_type: 'cost',
              threshold: 0.01,
              period: 'month',
              action: 'both',
            })
          }
        >
          save
        </button>
        <button data-testid="modal-close" onClick={() => (props.onClose as () => void)()}>
          close
        </button>
      </div>
    );
  },
}));

import TagLimitsSection from '../../src/components/TagLimitsSection';

const RULE = {
  id: 'r1',
  target_type: 'tag',
  agent_name: null,
  tag_name: 'project',
  tag_value: 'website',
  metric_type: 'cost',
  threshold: 0.01,
  period: 'month',
  action: 'both',
  is_active: true,
  trigger_count: 2,
  created_at: '2026-12-15 10:00:00',
};

const LOG = {
  id: 'l1',
  sent_at: '2026-12-15 10:00:00',
  actual_value: 4.95,
  threshold_value: 0.01,
  metric_type: 'cost',
  period_start: '2026-12-01 00:00:00',
  period_end: '2027-01-01 00:00:00',
  agent_name: null,
  target_tag: 'project: website',
};

function renderSection() {
  return render(() => <TagLimitsSection tagName="project" tagValue="website" />);
}

describe('TagLimitsSection', () => {
  beforeEach(() => {
    mocks.rules = [];
    mocks.logs = [];
    mocks.rulesFail = false;
    mocks.logsFail = false;
    mocks.selfHosted = false;
    mocks.emailConfigured = false;
    mocks.provider = null;
    mocks.providerFail = false;
    mocks.getNotificationRules
      .mockReset()
      .mockImplementation(() =>
        mocks.rulesFail ? Promise.reject(new Error('rules down')) : Promise.resolve(mocks.rules),
      );
    mocks.getNotificationLogs
      .mockReset()
      .mockImplementation(() =>
        mocks.logsFail ? Promise.reject(new Error('logs down')) : Promise.resolve(mocks.logs),
      );
    mocks.createNotificationRule
      .mockReset()
      .mockImplementation(() =>
        mocks.createFail ? Promise.reject(new Error('refused')) : Promise.resolve({}),
      );
    mocks.updateNotificationRule.mockReset().mockResolvedValue({});
    mocks.deleteNotificationRule
      .mockReset()
      .mockImplementation(() =>
        mocks.deleteFail ? Promise.reject(new Error('refused')) : Promise.resolve({}),
      );
    mocks.createFail = false;
    mocks.deleteFail = false;
    mocks.toastSuccess.mockReset();
  });

  it('loads the rules and the history of the pair, and describes what a limit counts', async () => {
    mocks.rules = [RULE];
    mocks.logs = [LOG];
    renderSection();
    expect(screen.getByText('Limits')).toBeDefined();
    expect(
      screen.getByText(
        'A limit on project: website counts every request that carries it, from any key.',
      ),
    ).toBeDefined();
    await waitFor(() => expect(screen.getByText('History')).toBeDefined());
    expect(screen.getByText('$4.95')).toBeDefined();
    expect(screen.getAllByText('$0.01').length).toBe(2);
    expect(mocks.getNotificationRules.mock.calls[0][0]).toEqual({
      tagName: 'project',
      tagValue: 'website',
    });
    expect(mocks.getNotificationLogs.mock.calls[0][0]).toEqual({
      tagName: 'project',
      tagValue: 'website',
    });
    expect(mocks.modalProps?.defaultPeriod).toBe('month');
    expect(mocks.modalProps?.description).toBe(
      'This limit counts every request that carries project: website, from any key.',
    );
  });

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
  });

  it('keeps the modal open when the create call fails', async () => {
    mocks.createFail = true;
    renderSection();
    fireEvent.click(screen.getByRole('button', { name: 'Create rule' }));
    fireEvent.click(screen.getByTestId('modal-save'));
    await waitFor(() => expect(mocks.createNotificationRule).toHaveBeenCalled());
    expect(mocks.toastSuccess).not.toHaveBeenCalled();
    expect(screen.getByTestId('limit-modal').getAttribute('data-open')).toBe('true');
    fireEvent.click(screen.getByTestId('modal-close'));
    expect(screen.getByTestId('limit-modal').getAttribute('data-open')).toBe('false');
  });

  it('edits a rule from its menu', async () => {
    mocks.rules = [RULE];
    renderSection();
    await waitFor(() => expect(screen.getByLabelText('Rule options')).toBeDefined());
    fireEvent.click(screen.getByLabelText('Rule options'));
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
    await waitFor(() => expect(screen.getByLabelText('Rule options')).toBeDefined());
    fireEvent.click(screen.getByLabelText('Rule options'));
    fireEvent.click(screen.getByText('Delete'));
    fireEvent.click(screen.getByText('Cancel'));
    expect(screen.queryByText('Delete rule', { selector: 'h2' })).toBeNull();

    fireEvent.click(screen.getByLabelText('Rule options'));
    fireEvent.click(screen.getByText('Delete'));
    const checkbox = document.querySelector(
      '.confirm-modal__confirm-row input[type="checkbox"]',
    ) as HTMLInputElement;
    fireEvent.click(checkbox);
    mocks.rules = [];
    fireEvent.click(screen.getByText('Delete rule', { selector: 'button' }));
    await waitFor(() => expect(mocks.toastSuccess).toHaveBeenCalledWith('Limit deleted'));
    expect(mocks.deleteNotificationRule).toHaveBeenCalledWith('r1');
    await waitFor(() => expect(screen.getByText('No rules yet')).toBeDefined());
  });

  it('closes the delete modal when the delete fails', async () => {
    mocks.rules = [RULE];
    mocks.deleteFail = true;
    renderSection();
    await waitFor(() => expect(screen.getByLabelText('Rule options')).toBeDefined());
    fireEvent.click(screen.getByLabelText('Rule options'));
    fireEvent.click(screen.getByText('Delete'));
    fireEvent.click(
      document.querySelector('.confirm-modal__confirm-row input[type="checkbox"]') as HTMLElement,
    );
    fireEvent.click(screen.getByText('Delete rule', { selector: 'button' }));
    await waitFor(() => expect(mocks.deleteNotificationRule).toHaveBeenCalled());
    await waitFor(() => expect(screen.queryByText('Delete rule', { selector: 'h2' })).toBeNull());
    expect(mocks.toastSuccess).not.toHaveBeenCalled();
  });

  it('shows an empty table and no history when the reads fail', async () => {
    mocks.rulesFail = true;
    mocks.logsFail = true;
    renderSection();
    await waitFor(() => expect(screen.getByText('No rules yet')).toBeDefined());
    expect(screen.queryByText('History')).toBeNull();
  });

  it('knows whether a self-hosted install can send the alert emails', async () => {
    mocks.selfHosted = true;
    renderSection();
    await waitFor(() =>
      expect(screen.getByTestId('limit-modal').getAttribute('data-has-provider')).toBe('false'),
    );
  });

  it('counts a saved provider or a configured sender on self-hosted', async () => {
    mocks.selfHosted = true;
    mocks.provider = { provider: 'resend' };
    const first = renderSection();
    await waitFor(() =>
      expect(screen.getByTestId('limit-modal').getAttribute('data-has-provider')).toBe('true'),
    );
    first.unmount();
    mocks.provider = null;
    mocks.providerFail = true;
    mocks.emailConfigured = true;
    renderSection();
    await waitFor(() =>
      expect(screen.getByTestId('limit-modal').getAttribute('data-has-provider')).toBe('true'),
    );
  });
});
