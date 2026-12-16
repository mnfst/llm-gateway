import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@solidjs/testing-library';
import { LOG, RULE, mocks, resetMocks } from './tag-limits-section.mocks';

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

describe('TagLimitsSection: reads', () => {
  beforeEach(resetMocks);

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

  it('says the rules could not load instead of "No rules yet", and retries', async () => {
    mocks.rulesFail = true;
    mocks.logsFail = true;
    renderSection();
    await waitFor(() => expect(screen.getByText('Could not load the limits')).toBeDefined());
    expect(screen.getByText('rules down')).toBeDefined();
    expect(screen.queryByText('No rules yet')).toBeNull();
    expect(screen.queryByText('History')).toBeNull();

    mocks.rulesFail = false;
    mocks.rules = [RULE];
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(screen.getByText('$0.01')).toBeDefined());
    expect(screen.queryByText('Could not load the limits')).toBeNull();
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
