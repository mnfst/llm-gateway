import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import * as notifications from '../../../src/services/api/notifications';

vi.mock('../../../src/services/toast-store.js', () => ({
  toast: { error: vi.fn(), success: vi.fn(), warning: vi.fn() },
}));

function setupFetch(response: unknown = {}, status = 200): ReturnType<typeof vi.fn> {
  const fetchMock = vi.fn().mockResolvedValue({
    ok: status >= 200 && status < 300,
    status,
    json: async () => response,
    text: async () => (typeof response === 'string' ? response : JSON.stringify(response)),
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

describe('notifications API client', () => {
  beforeEach(() => {
    vi.stubGlobal('window', { location: { origin: 'http://localhost', pathname: '/' } });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('getNotificationLogs forwards agent_name as a query param', async () => {
    const fetchMock = setupFetch([]);
    await notifications.getNotificationLogs('demo');
    const url = fetchMock.mock.calls[0][0] as string;
    expect(url).toContain('/api/v1/notifications/logs');
    expect(url).toContain('agent_name=demo');
  });

  it('getNotificationRules forwards agent_name as a query param', async () => {
    const fetchMock = setupFetch([]);
    await notifications.getNotificationRules('demo');
    const url = fetchMock.mock.calls[0][0] as string;
    expect(url).toContain('/api/v1/notifications');
    expect(url).toContain('agent_name=demo');
  });

  it('getNotificationRules and getNotificationLogs take a tag pair', async () => {
    const fetchMock = setupFetch([]);
    await notifications.getNotificationRules({ tagName: 'project', tagValue: 'a,b c' });
    await notifications.getNotificationLogs({ tagName: 'project', tagValue: 'website' });
    const rulesUrl = new URL(fetchMock.mock.calls[0][0] as string);
    expect(rulesUrl.pathname).toBe('/api/v1/notifications');
    expect(rulesUrl.searchParams.get('tag_name')).toBe('project');
    expect(rulesUrl.searchParams.get('tag_value')).toBe('a,b c');
    expect(rulesUrl.searchParams.has('agent_name')).toBe(false);
    const logsUrl = new URL(fetchMock.mock.calls[1][0] as string);
    expect(logsUrl.pathname).toBe('/api/v1/notifications/logs');
    expect(logsUrl.searchParams.get('tag_value')).toBe('website');
  });

  it('getKeyTagRules reads the tag limits of a key', async () => {
    const fetchMock = setupFetch([]);
    await notifications.getKeyTagRules('demo agent');
    const url = new URL(fetchMock.mock.calls[0][0] as string);
    expect(url.pathname).toBe('/api/v1/notifications/tag-rules');
    expect(url.searchParams.get('agent_name')).toBe('demo agent');
  });

  it('createNotificationRule POSTs a tag target', async () => {
    const fetchMock = setupFetch({});
    await notifications.createNotificationRule({
      tag_name: 'project',
      tag_value: 'website',
      metric_type: 'cost',
      threshold: 0.01,
      period: 'month',
      action: 'both',
    });
    const [, init] = fetchMock.mock.calls[0];
    expect(JSON.parse((init as RequestInit).body as string)).toEqual({
      tag_name: 'project',
      tag_value: 'website',
      metric_type: 'cost',
      threshold: 0.01,
      period: 'month',
      action: 'both',
    });
  });

  it('createNotificationRule POSTs the rule payload', async () => {
    const fetchMock = setupFetch({});
    await notifications.createNotificationRule({
      agent_name: 'demo',
      metric_type: 'cost',
      threshold: 10,
      period: 'day',
    });
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toContain('/api/v1/notifications');
    expect((init as RequestInit).method).toBe('POST');
    expect(JSON.parse((init as RequestInit).body as string)).toEqual({
      agent_name: 'demo',
      metric_type: 'cost',
      threshold: 10,
      period: 'day',
    });
  });

  it('updateNotificationRule PATCHes by id', async () => {
    const fetchMock = setupFetch({});
    await notifications.updateNotificationRule('rule-1', { is_active: false });
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toContain('/api/v1/notifications/rule-1');
    expect((init as RequestInit).method).toBe('PATCH');
    expect(JSON.parse((init as RequestInit).body as string)).toEqual({ is_active: false });
  });

  it('deleteNotificationRule DELETEs by id', async () => {
    const fetchMock = setupFetch({});
    await notifications.deleteNotificationRule('rule-1');
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toContain('/api/v1/notifications/rule-1');
    expect((init as RequestInit).method).toBe('DELETE');
  });

  it('getEmailProvider returns null when configured=false', async () => {
    setupFetch({
      provider: 'mailgun',
      domain: null,
      keyPrefix: '',
      is_active: false,
      notificationEmail: null,
      configured: false,
    });
    const out = await notifications.getEmailProvider();
    expect(out).toBeNull();
  });

  it('getEmailProvider returns the config when configured is absent', async () => {
    setupFetch({
      provider: 'mailgun',
      domain: 'mg.example.com',
      keyPrefix: 'key-abc',
      is_active: true,
      notificationEmail: 'admin@example.com',
    });
    const out = await notifications.getEmailProvider();
    expect(out).toEqual({
      provider: 'mailgun',
      domain: 'mg.example.com',
      keyPrefix: 'key-abc',
      is_active: true,
      notificationEmail: 'admin@example.com',
    });
  });

  it('setEmailProvider POSTs the email-provider payload', async () => {
    const fetchMock = setupFetch({});
    await notifications.setEmailProvider({
      provider: 'mailgun',
      apiKey: 'key',
      domain: 'mg.example.com',
      notificationEmail: 'admin@example.com',
    });
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toContain('/api/v1/notifications/email-provider');
    expect((init as RequestInit).method).toBe('POST');
    expect(JSON.parse((init as RequestInit).body as string)).toEqual({
      provider: 'mailgun',
      apiKey: 'key',
      domain: 'mg.example.com',
      notificationEmail: 'admin@example.com',
    });
  });

  it('removeEmailProvider DELETEs the email provider', async () => {
    const fetchMock = setupFetch({});
    await notifications.removeEmailProvider();
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toContain('/api/v1/notifications/email-provider');
    expect((init as RequestInit).method).toBe('DELETE');
  });

  it('testEmailProvider POSTs to /test', async () => {
    const fetchMock = setupFetch({ success: true });
    const out = await notifications.testEmailProvider({
      provider: 'mailgun',
      apiKey: 'key',
      domain: 'mg.example.com',
      to: 'foo@bar.com',
    });
    expect(out).toEqual({ success: true });
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toContain('/api/v1/notifications/email-provider/test');
    expect((init as RequestInit).method).toBe('POST');
  });

  it('testSavedEmailProvider POSTs to /test-saved with the recipient and the domain', async () => {
    const fetchMock = setupFetch({ success: false, error: 'no-config' });
    const out = await notifications.testSavedEmailProvider('foo@bar.com', 'mg.bar.com');
    expect(out).toEqual({ success: false, error: 'no-config' });
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toContain('/api/v1/notifications/email-provider/test-saved');
    expect((init as RequestInit).method).toBe('POST');
    expect(JSON.parse((init as RequestInit).body as string)).toEqual({
      to: 'foo@bar.com',
      domain: 'mg.bar.com',
    });
  });
});
