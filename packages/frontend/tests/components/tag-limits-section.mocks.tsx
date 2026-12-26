import { vi } from 'vitest';

/** Shared state of the TagLimitsSection tests' mocks (see the vi.mock calls in each file). */
export const mocks = {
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
  saveResult: undefined as unknown,
  toastSuccess: vi.fn(),
};

export const apiMock = () => ({
  getNotificationRules: (...args: unknown[]) => mocks.getNotificationRules(...args),
  getNotificationLogs: (...args: unknown[]) => mocks.getNotificationLogs(...args),
  createNotificationRule: (...args: unknown[]) => mocks.createNotificationRule(...args),
  updateNotificationRule: (...args: unknown[]) => mocks.updateNotificationRule(...args),
  deleteNotificationRule: (...args: unknown[]) => mocks.deleteNotificationRule(...args),
  getEmailProvider: () =>
    mocks.providerFail ? Promise.reject(new Error('boom')) : Promise.resolve(mocks.provider),
});

export const setupStatusMock = () => ({
  checkIsSelfHosted: () => Promise.resolve(mocks.selfHosted),
  checkEmailConfigured: () => Promise.resolve(mocks.emailConfigured),
});

export const toastMock = () => ({
  toast: { success: (...args: unknown[]) => mocks.toastSuccess(...args), error: vi.fn() },
});

/** A stand-in for the rule dialog: Save sends one fixed rule and keeps what onSave answered. */
export const modalMock = () => ({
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
          onClick={() => {
            mocks.saveResult = (props.onSave as (data: unknown) => unknown)({
              metric_type: 'cost',
              threshold: 0.01,
              period: 'month',
              action: 'both',
            });
          }}
        >
          save
        </button>
        <button data-testid="modal-close" onClick={() => (props.onClose as () => void)()}>
          close
        </button>
      </div>
    );
  },
});

export const RULE = {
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

export const LOG = {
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

/** Back to an account with no rule, no history, and calls that succeed. */
export function resetMocks(): void {
  mocks.rules = [];
  mocks.logs = [];
  mocks.rulesFail = false;
  mocks.logsFail = false;
  mocks.selfHosted = false;
  mocks.emailConfigured = false;
  mocks.provider = null;
  mocks.providerFail = false;
  mocks.createFail = false;
  mocks.deleteFail = false;
  mocks.saveResult = undefined;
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
  mocks.toastSuccess.mockReset();
}
