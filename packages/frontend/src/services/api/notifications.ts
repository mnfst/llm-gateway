import { fetchJson, fetchMutate } from './core.js';

export interface NotificationRule {
  id: string;
  /** 'agent' limits one key; 'tag' limits every request that carried one pair. */
  target_type?: 'agent' | 'tag';
  /** The key of a key rule; null for a tag rule. */
  agent_name: string | null;
  tag_name?: string | null;
  tag_value?: string | null;
  metric_type: 'tokens' | 'cost';
  threshold: number;
  period: 'hour' | 'day' | 'week' | 'month';
  action: 'notify' | 'block' | 'both';
  is_active: boolean;
  trigger_count: number;
  created_at: string;
}

export interface NotificationLog {
  id: string;
  sent_at: string;
  actual_value: number;
  threshold_value: number;
  metric_type: 'tokens' | 'cost';
  period_start: string;
  period_end: string;
  /** The key of a key rule; null for a tag rule. */
  agent_name: string | null;
  /** "name: value" of a tag rule; null for a key rule. */
  target_tag?: string | null;
}

/** One tag pair a limit targets. */
export interface LimitTagPair {
  tagName: string;
  tagValue: string;
}

/** A key name, or a tag pair: the target of a list, a log or a new rule. */
export type LimitTargetRef = string | LimitTagPair;

function targetQuery(target: LimitTargetRef): Record<string, string> {
  if (typeof target === 'string') return { agent_name: target };
  return { tag_name: target.tagName, tag_value: target.tagValue };
}

export function getNotificationLogs(target: LimitTargetRef) {
  return fetchJson<NotificationLog[]>('/notifications/logs', targetQuery(target));
}

export function getNotificationRules(target: LimitTargetRef) {
  return fetchJson<NotificationRule[]>('/notifications', targetQuery(target));
}

/** The tag limits that can block a key's requests, shown read-only on its Limits tab. */
export function getKeyTagRules(agentName: string) {
  return fetchJson<NotificationRule[]>('/notifications/tag-rules', { agent_name: agentName });
}

export function createNotificationRule(
  data: {
    metric_type: string;
    threshold: number;
    period: string;
    action?: string;
  } & ({ agent_name: string } | { tag_name: string; tag_value: string }),
) {
  return fetchMutate('/notifications', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
  });
}

export function updateNotificationRule(id: string, data: Record<string, unknown>) {
  return fetchMutate(`/notifications/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
  });
}

export function deleteNotificationRule(id: string) {
  return fetchMutate(`/notifications/${encodeURIComponent(id)}`, { method: 'DELETE' });
}

export interface EmailProviderConfig {
  provider: string;
  domain: string | null;
  keyPrefix: string;
  is_active: boolean;
  notificationEmail: string | null;
}

export async function getEmailProvider(): Promise<EmailProviderConfig | null> {
  const data = await fetchJson<EmailProviderConfig & { configured?: boolean }>(
    '/notifications/email-provider',
  );
  if ('configured' in data && data.configured === false) return null;
  return data;
}

export function setEmailProvider(data: {
  provider: string;
  apiKey?: string;
  domain?: string;
  notificationEmail?: string;
}) {
  return fetchMutate('/notifications/email-provider', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
  });
}

export function removeEmailProvider() {
  return fetchMutate('/notifications/email-provider', { method: 'DELETE' });
}

export function testEmailProvider(data: {
  provider: string;
  apiKey: string;
  domain?: string;
  to: string;
}) {
  return fetchMutate<{ success: boolean; error?: string }>('/notifications/email-provider/test', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
  });
}

export function testSavedEmailProvider(to: string, domain: string) {
  return fetchMutate<{ success: boolean; error?: string }>(
    '/notifications/email-provider/test-saved',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ to, domain }),
    },
  );
}
