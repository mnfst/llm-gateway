import { fireEvent, render, screen, waitFor } from '@solidjs/testing-library';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mockGetMessageDetails = vi.fn();

vi.mock('../../src/services/api/messages.js', () => ({
  getMessageDetails: (...args: unknown[]) => mockGetMessageDetails(...args),
}));

const mockGetWorkflowRun = vi.fn();
vi.mock('../../src/services/api/workflow.js', () => ({
  getWorkflowRunOfRequest: (...args: unknown[]) => mockGetWorkflowRun(...args),
}));

vi.mock('../../src/components/ProviderIcon.jsx', () => ({
  providerIcon: (provider: string) => <span data-provider={provider} />,
}));

vi.mock('../../src/components/AuthBadge.js', () => ({
  authBadgeFor: (authType: string) => <span data-auth={authType} />,
}));

vi.mock('../../src/components/MessageDetailsSections.jsx', () => ({
  formatParamValue: (value: unknown) => JSON.stringify(value),
}));

import RequestDrawer from '../../src/components/RequestDrawer';

const fullMessage = {
  id: 'request-1234567890',
  status: 'auto_fixed',
  provider: 'openai',
  model: 'requested-model',
  model_id: 'requested-model-id',
  auth_type: 'api_key',
  timestamp: '2026-07-15T10:11:12Z',
  trace_id: 'request-trace',
  service_type: 'chat',
  session_key: 'session',
  description: 'request description',
  error_message: 'request failed',
  fallback_from_model: 'old-model',
  fallback_index: 1,
  autofix_applied: true,
  autofix_status: 'retry_succeeded',
  autofix_decision: {
    status: 'patched',
    issueId: 'issue',
    patchId: null,
    healAttemptId: 'heal',
  },
  attempts: [
    {
      id: 'attempt-1',
      status: 'auto_fixed',
      provider: 'openai',
      model: 'gpt-4o',
      model_id: 'gpt-4o-id',
      auth_type: 'api_key',
      error_message: 'bad parameter',
      error_origin: 'provider',
      error_class: 'invalid_request',
      error_http_status: 400,
      trace_id: 'trace-1',
      routing_tier: 'default',
      routing_reason: 'configured',
      service_type: 'chat',
      session_key: 'session-1',
      description: 'first',
      duration_ms: 123,
      cost_usd: '0.0123',
      input_tokens: 10,
      output_tokens: 20,
      request_headers: { zeta: 'z', alpha: 'a' },
      request_params: { temperature: 0.2, nested: { ok: true } },
      autofix_applied: true,
      autofix_operations: [{ type: 'rename', from: 'old', to: 'new' }, { type: 'remove' }],
      autofix_decision: {
        status: 'patched',
        issueId: 'attempt-issue',
        patchId: null,
        healAttemptId: 'attempt-heal',
      },
      autofix_sibling: { id: 'sibling' },
    },
    {
      id: 'attempt-2',
      status: 'rate_limited',
      fallback_from_model: 'gpt-4o',
      provider: null,
      model: null,
      auth_type: null,
    },
    {
      id: 'attempt-3',
      status: 'ok',
      autofix_role: 'retry',
      provider: 'anthropic',
      model: 'claude',
      auth_type: 'subscription',
    },
    {
      id: 'attempt-4',
      status: 'error',
      provider: 'openai',
      model: 'gpt',
      auth_type: 'api_key',
    },
  ],
};

describe('RequestDrawer', () => {
  beforeEach(() => {
    mockGetWorkflowRun.mockReset();
    mockGetWorkflowRun.mockResolvedValue(null);
  });

  it('shows the steps of the workflow the request went through', async () => {
    mockGetMessageDetails.mockResolvedValue({ message: fullMessage });
    mockGetWorkflowRun.mockResolvedValue({
      result: {
        steps: [
          {
            nodeId: 'request',
            type: 'start',
            label: 'Request',
            phase: 'request',
            output: 'next',
            detail: {},
            durationMs: 0,
          },
          {
            nodeId: 'mask',
            type: 'guard',
            label: 'Mask personal data',
            phase: 'request',
            output: 'next',
            detail: { guardrail: 'presidio', flagged: true, found: 2, action: 'mask' },
            durationMs: 4,
          },
          {
            // A step kept from a version that had another kind of step.
            nodeId: 'check',
            type: 'classifier',
            label: 'Off-limits topic?',
            phase: 'request',
            output: 'no',
            detail: { failed: 'timeout' },
            durationMs: 900,
          },
          {
            nodeId: 'stop',
            type: 'block',
            label: 'Block',
            phase: 'request',
            output: null,
            detail: {},
            durationMs: 0,
          },
          {
            nodeId: 'restore',
            type: 'restore',
            label: 'Restore data',
            phase: 'response',
            output: 'next',
            detail: { restored: 2 },
            durationMs: 0,
          },
        ],
        outcome: 'blocked',
        usage: { calls: 1, inputTokens: 10, outputTokens: 2, costUsd: 0.00002 },
        durationMs: 1200,
        error: null,
      },
    });
    render(() => <RequestDrawer messageId="request-1234567890" onClose={vi.fn()} />);

    const list = await waitFor(() => screen.getByTestId('drawer-workflow-steps'));
    expect(mockGetWorkflowRun).toHaveBeenCalledWith(fullMessage.id);
    const rows = Array.from(list.querySelectorAll('.wf-steps__row'));
    const cell = (row: Element, name: string) =>
      row.querySelector(`.wf-steps__${name}`)?.textContent ?? '';
    expect(rows.map((row) => cell(row, 'name'))).toEqual([
      'Request',
      'Mask personal data',
      'Off-limits topic?',
      'Block',
      'Restore data',
    ]);
    expect(rows.map((row) => cell(row, 'stage'))).toEqual([
      'Before the model',
      '',
      '',
      '',
      'After the model',
    ]);
    expect(cell(rows[1], 'kind')).toBe('Guardrail · Presidio');
    expect(cell(rows[1], 'outcome')).toBe('2 masked');
    expect(cell(rows[2], 'outcome')).toBe('no');
    expect(rows[2].classList.contains('wf-steps__row--warn')).toBe(true);
    expect(rows[3].classList.contains('wf-steps__row--blocked')).toBe(true);
    expect(cell(rows[4], 'outcome')).toBe('2 restored');
    expect(cell(rows[2], 'time')).toBe('900 ms');
    expect(list.querySelector('.wf-steps__meta')?.textContent).toBe(
      '5 steps · steps $0.00002 · 1.2 s in steps',
    );
    expect(list.querySelector('.wf-steps__error')).toBeNull();
  });

  it('names the guardrail and the route of a step, and shows why a run failed', async () => {
    mockGetMessageDetails.mockResolvedValue({ message: fullMessage });
    const step = (over: Record<string, unknown>) => ({
      nodeId: 'n',
      label: '',
      phase: 'request',
      output: 'next',
      durationMs: 1200,
      detail: {},
      ...over,
    });
    mockGetWorkflowRun.mockResolvedValue({
      result: {
        steps: [
          step({
            type: 'guard',
            label: 'Llama Guard',
            detail: { guardrail: 'llama_guard', flagged: false, costUsd: 0.0004 },
          }),
          step({ type: 'inference', detail: { source: 'routing', tier: null } }),
          // A route that is gone keeps its id: a run stores no name.
          step({ type: 'inference', detail: { source: 'tier', tier: 'tier-gone' } }),
        ],
        outcome: 'error',
        usage: { calls: 0, inputTokens: 0, outputTokens: 0, costUsd: 0 },
        durationMs: 5,
        error: 'The workflow did not reach a model.',
      },
    });
    render(() => <RequestDrawer messageId="request-1234567890" onClose={vi.fn()} />);

    const list = await waitFor(() => screen.getByTestId('drawer-workflow-steps'));
    const rows = Array.from(list.querySelectorAll('.wf-steps__row'));
    expect(rows[0].querySelector('.wf-steps__kind')?.textContent).toBe('Guardrail · Llama Guard');
    expect(rows[0].querySelector('.wf-steps__outcome')?.textContent).toBe('nothing flagged');
    expect(rows[0].querySelector('.wf-steps__time')?.textContent).toBe('$0.00040 · 1.2 s');
    expect(rows[1].querySelector('.wf-steps__outcome')?.textContent).toBe('Default route');
    expect(rows[2].querySelector('.wf-steps__outcome')?.textContent).toBe('tier-gone');
    expect(rows[1].querySelector('.wf-steps__stage')?.textContent).toBe('Model');
    expect(list.querySelector('.wf-steps__meta')?.textContent).toBe('3 steps · 5 ms in steps');
    expect(list.querySelector('.wf-steps__error')?.textContent).toBe(
      'The workflow did not reach a model.',
    );
  });

  it('shows no workflow steps when the request went through none, or the lookup fails', async () => {
    mockGetMessageDetails.mockResolvedValue({ message: fullMessage });
    mockGetWorkflowRun.mockRejectedValue(new Error('offline'));
    render(() => <RequestDrawer messageId="request-1234567890" onClose={vi.fn()} />);

    await waitFor(() => expect(mockGetWorkflowRun).toHaveBeenCalled());
    expect(screen.queryByTestId('drawer-workflow-steps')).toBeNull();
  });

  it('renders request attempts, metadata, tabs, and close interactions', async () => {
    mockGetMessageDetails.mockResolvedValue({ message: fullMessage });
    const onClose = vi.fn();
    const { container } = render(() => (
      <RequestDrawer messageId="request-1234567890" onClose={onClose} />
    ));

    await waitFor(() => expect(screen.getByText('Request request-1234')).toBeDefined());
    expect(mockGetMessageDetails).toHaveBeenCalledWith('request-1234567890');
    expect(screen.getAllByText('Autofixed').length).toBeGreaterThan(0);
    expect(screen.getByText('Autofix: Retry succeeded')).toBeDefined();
    // The header meta row carries NO fallback/autofix badge: that story belongs
    // to the attempts (sidebar icons + context cards), not the request title.
    expect(container.querySelector('.drawer__meta-row .trigger-badge')).toBeNull();
    // The branded badges still exist further down, on the attempt content.
    expect(screen.getAllByText('autofix').length).toBeGreaterThan(0);
    // Sidebar attempt icons use the same branded squares.
    expect(container.querySelector('.attempt-item__icon .fallback-icon')).not.toBeNull();
    expect(container.querySelector('.attempt-item__icon .autofix-icon')).not.toBeNull();
    expect(screen.getByText('bad parameter')).toBeDefined();
    expect(screen.getByText('invalid_request')).toBeDefined();
    expect(screen.getByText('$0.0123')).toBeDefined();
    // Autofix context card: role-aware copy + operations table.
    expect(container.textContent).toContain('rename: old → new');

    fireEvent.click(screen.getByText('Request headers'));
    expect(screen.getByText('alpha')).toBeDefined();
    expect(screen.getByText('zeta')).toBeDefined();
    fireEvent.click(screen.getByText('Model params'));
    expect(screen.getByText('temperature')).toBeDefined();
    expect(screen.getByText('0.2')).toBeDefined();

    const attempts = container.querySelectorAll('.attempt-item');
    fireEvent.click(attempts[1]!);
    expect(screen.getByText('Rate limited')).toBeDefined();
    fireEvent.click(attempts[2]!);
    expect(screen.getAllByText('Success').length).toBeGreaterThan(0);
    fireEvent.click(attempts[3]!);
    expect(screen.getAllByText('Failed').length).toBeGreaterThan(0);

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onClose).toHaveBeenCalled();
    fireEvent.click(screen.getByLabelText('Close'));
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it.each([
    [{ fallback_from_model: 'old' }, 'fallback'],
    [{ autofix_role: 'retry' }, 'autofix'],
    [{}, 'initial'],
  ])('builds a single %s attempt when no attempt array is present', async (extra, type) => {
    mockGetMessageDetails.mockResolvedValue({
      ...fullMessage,
      ...extra,
      attempts: undefined,
      status: 'success',
      autofix_applied: false,
      fallback_index: undefined,
      fallback_from_model: (extra as { fallback_from_model?: string }).fallback_from_model,
      autofix_role: (extra as { autofix_role?: string }).autofix_role,
      request_headers: { header: 'value' },
      request_params: { max_tokens: 10 },
      cost: 0,
      duration_ms: 0,
      input_tokens: 0,
      output_tokens: 0,
    });
    const { container } = render(() => (
      <RequestDrawer messageId={`single-${type}`} onClose={vi.fn()} />
    ));
    await waitFor(() => expect(container.querySelector('.attempt-item')).not.toBeNull());
    expect(container.querySelector('.drawer-kv:nth-child(2)')?.textContent).toContain(type);
  });

  it('shows the key name and its tags in the header', async () => {
    mockGetMessageDetails.mockResolvedValue({
      message: { ...fullMessage, agent_name: 'support-bot', tags: { team: 'growth' } },
    });
    render(() => <RequestDrawer messageId="request-1234567890" onClose={vi.fn()} />);

    const row = await waitFor(() => screen.getByTestId('drawer-tags'));
    expect(row.textContent).toContain('Key support-bot');
    expect(row.querySelector('.tag-chip')?.textContent).toBe('team: growth');
    expect(row.querySelector('a.tag-chip')?.getAttribute('href')).toBe('/tags/team/growth');
  });

  it('shows the tags without a key name when the request has none', async () => {
    mockGetMessageDetails.mockResolvedValue({
      message: { ...fullMessage, agent_name: null, tags: { team: 'growth' } },
    });
    render(() => <RequestDrawer messageId="request-1234567890" onClose={vi.fn()} />);

    const row = await waitFor(() => screen.getByTestId('drawer-tags'));
    expect(row.textContent).not.toContain('Key');
  });

  it('leaves the tags row out when the request has no key name and no tag', async () => {
    mockGetMessageDetails.mockResolvedValue({
      message: { ...fullMessage, agent_name: null, tags: {} },
    });
    render(() => <RequestDrawer messageId="request-1234567890" onClose={vi.fn()} />);

    await waitFor(() => expect(screen.getByText('Request request-1234')).toBeDefined());
    expect(screen.queryByTestId('drawer-tags')).toBeNull();
  });

  it('treats a present empty attempts array as an authoritative zero-attempt request', async () => {
    mockGetMessageDetails.mockResolvedValue({
      message: {
        ...fullMessage,
        attempts: [],
        status: 'failed',
        provider: null,
        model: null,
        auth_type: null,
      },
    });
    const { container } = render(() => (
      <RequestDrawer messageId="zero-attempt" onClose={vi.fn()} />
    ));

    await waitFor(() =>
      expect(
        screen.getByText('Manifest rejected this request before contacting a provider.'),
      ).toBeDefined(),
    );
    expect(container.querySelector('.attempt-item')).toBeNull();
    expect(container.querySelector('.drawer__sidebar')).toBeNull();
    expect(screen.queryByText('Messages')).toBeNull();
  });

  it('shows Messages inside each attempt and scopes the payload to the selected attempt', async () => {
    mockGetMessageDetails.mockResolvedValue({
      message: {
        ...fullMessage,
        attempts: fullMessage.attempts.map((attempt, index) =>
          index === 0
            ? {
                ...attempt,
                recording: {
                  request_body: {
                    messages: [{ role: 'user', content: 'Recorded user turn' }],
                  },
                  response_body: {
                    type: 'json',
                    body: {
                      choices: [
                        {
                          message: {
                            role: 'assistant',
                            content: 'Recorded assistant turn',
                          },
                        },
                      ],
                    },
                  },
                  api_format: 'chat_completions',
                },
              }
            : { ...attempt, recording: null },
        ),
      },
    });
    const { container } = render(() => (
      <RequestDrawer messageId="recorded-request" onClose={vi.fn()} />
    ));

    await waitFor(() => expect(screen.getByText('Messages')).toBeDefined());
    expect(screen.getByText('Tools')).toBeDefined();
    fireEvent.click(screen.getByText('Messages'));

    expect(
      screen.getByText('Recorded user turn', {
        selector: '.request-message__content',
      }),
    ).toBeDefined();
    expect(
      screen.getByText('Recorded assistant turn', {
        selector: '.request-message__content',
      }),
    ).toBeDefined();

    // Switch to attempt 1 — no recording, so Messages/Tools/Raw tabs do not appear.
    fireEvent.click(container.querySelectorAll('.attempt-item')[1]!);
    expect(screen.queryByText('Messages')).toBeNull();
    expect(screen.queryByText('Tools')).toBeNull();
    expect(
      screen.queryByText('Recorded user turn', {
        selector: '.request-message__content',
      }),
    ).toBeNull();
  });

  it.each([
    ['pending', 'Pending', '—'],
    ['cancelled', 'Cancelled', 'CXL'],
  ])('renders %s as a neutral non-error outcome', async (status, label, code) => {
    mockGetMessageDetails.mockResolvedValue({
      message: {
        id: `request-${status}`,
        status,
        timestamp: '2026-07-15T10:11:12Z',
        attempts: [
          {
            id: `attempt-${status}`,
            status,
            provider: 'openai',
            model: 'gpt-5',
          },
        ],
      },
    });
    const { container } = render(() => (
      <RequestDrawer messageId={`request-${status}`} onClose={vi.fn()} />
    ));

    await waitFor(() => expect(screen.getAllByText(label).length).toBeGreaterThan(0));
    expect(screen.getAllByText(code).length).toBeGreaterThan(0);
    expect(container.querySelector('.drawer-status--neutral')).not.toBeNull();
    expect(container.querySelector('.attempt-code--neutral')).not.toBeNull();
    expect(container.querySelector('.attempt-code--error')).toBeNull();
  });

  it('shows a stable message for historical failed Attempts with no captured message', async () => {
    mockGetMessageDetails.mockResolvedValue({
      message: {
        id: 'request-failed-empty',
        status: 'failed',
        timestamp: '2026-07-15T10:11:12Z',
        attempts: [
          {
            id: 'attempt-failed-empty',
            status: 'failed',
            provider: 'openai',
            model: 'gpt-5',
          },
        ],
      },
    });
    render(() => <RequestDrawer messageId="request-failed-empty" onClose={vi.fn()} />);

    await waitFor(() =>
      expect(screen.getByText('Request failed without an error message.')).toBeDefined(),
    );
  });

  it('shows loading state while an open request is unresolved and stays closed for null', () => {
    mockGetMessageDetails.mockReturnValue(new Promise(() => {}));
    const { container, unmount } = render(() => (
      <RequestDrawer messageId="pending" onClose={vi.fn()} />
    ));
    expect(screen.getByText('Loading...')).toBeDefined();
    expect(container.querySelector('.drawer--open')).not.toBeNull();
    unmount();

    const closed = render(() => <RequestDrawer messageId={null} onClose={vi.fn()} />);
    expect(closed.container.querySelector('.drawer--open')).toBeNull();
    expect(screen.queryByText('Loading...')).toBeNull();
  });

  it('stacks the context cards WITH the error card (cumulative, never exclusive)', async () => {
    // A real fallback chain: attempt 1 fails (auth), attempt 2 recovers.
    mockGetMessageDetails.mockResolvedValue({
      message: {
        id: 'fb-chain',
        status: 'ok',
        model: 'gpt-4.1-nano',
        provider: 'openai',
        auth_type: 'api_key',
        timestamp: '2026-07-15T10:11:12Z',
        attempts: [
          {
            id: 'fb-1',
            status: 'fallback_error',
            provider: 'deepseek',
            model: 'deepseek-chat',
            auth_type: 'api_key',
            error_message: 'Authentication Fails',
            error_origin: 'provider',
            error_class: 'auth',
            error_http_status: 401,
          },
          {
            id: 'fb-2',
            status: 'ok',
            provider: 'openai',
            model: 'gpt-4.1-nano',
            auth_type: 'api_key',
            fallback_from_model: 'deepseek-chat',
            fallback_index: 0,
          },
        ],
      },
    });
    const { container } = render(() => <RequestDrawer messageId="fb-chain" onClose={vi.fn()} />);
    await waitFor(() => expect(container.querySelectorAll('.attempt-item').length).toBe(2));

    // Sidebar shows binary HTTP-code tags: red 401 on the failure, green 200
    // on the success — recovery is NOT encoded in the tag color.
    const codes = [...container.querySelectorAll('.attempt-item .attempt-code')].map((e) => ({
      code: e.textContent?.trim(),
      ok: e.classList.contains('attempt-code--ok'),
    }));
    expect(codes).toEqual([
      { code: '401', ok: false },
      { code: '200', ok: true },
    ]);
    // The Details Status row carries the code too.
    expect(container.querySelector('.drawer-kv .attempt-code')?.textContent?.trim()).toBe('401');

    // Attempt 1 (failed): the error card AND the fallback CONSEQUENCE card,
    // together — and in reading order: error first, consequence after.
    expect(screen.getByText('Authentication Fails')).toBeDefined();
    expect(screen.getByText('Error')).toBeDefined();
    const text = container.textContent!;
    const errorIdx = text.indexOf('Authentication Fails');
    const consequenceIdx = text.indexOf('Recovered by fallback to gpt-4.1-nano');
    expect(consequenceIdx).toBeGreaterThan(errorIdx);
    // Branded title: the little logotype badge, not an uppercase word.
    expect(container.querySelector('.trigger-badge--fallback .fallback-icon')).not.toBeNull();

    // Attempt 2 (recovery): fallback ORIGIN card explaining where it came from.
    const attempts = container.querySelectorAll('.attempt-item');
    fireEvent.click(attempts[1]!);
    await waitFor(() => expect(container.textContent).toContain('Fell back from deepseek-chat'));
    expect(screen.queryByText('Error')).toBeNull();
  });

  describe('a request that cannot be loaded (LEAD-D4)', () => {
    it('says "Request not found" for an unknown id instead of loading forever', async () => {
      const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
      mockGetMessageDetails.mockRejectedValueOnce(
        new Error('{"message":"Message not found","error":"Not Found","statusCode":404}'),
      );
      const onClose = vi.fn();
      const { container } = render(() => (
        <RequestDrawer messageId="00000000-0000-0000-0000-000000000000" onClose={onClose} />
      ));
      await waitFor(() =>
        expect(container.querySelector('.drawer__title')?.textContent).toBe('Request not found'),
      );
      expect(container.textContent).toContain('It may have been deleted');
      expect(container.textContent).not.toContain('Loading...');
      expect(consoleError).not.toHaveBeenCalled();
      fireEvent.click(screen.getByLabelText('Close'));
      expect(onClose).toHaveBeenCalled();
      consoleError.mockRestore();
    });

    it('says the request could not be loaded on any other failure', async () => {
      mockGetMessageDetails.mockRejectedValueOnce(
        new Error('API error: 500 Internal Server Error'),
      );
      const { container } = render(() => <RequestDrawer messageId="msg-err" onClose={() => {}} />);
      await waitFor(() =>
        expect(container.querySelector('.drawer__title')?.textContent).toBe('Request unavailable'),
      );
      expect(container.textContent).toContain('This request could not be loaded.');
    });
  });
});
