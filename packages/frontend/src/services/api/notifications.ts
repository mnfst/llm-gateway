import { fetchJson, fetchMutate } from './core.js';

export interface NotificationRule {
  id: string;
  /** 'agent' limits one key; 'label' limits every request that carried one pair. */
  target_type?: 'agent' | 'label';
  /** The key of a key rule; null for a label rule. */
  agent_name: string | null;
  label_name?: string | null;
  label_value?: string | null;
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
  /** The key of a key rule; null for a label rule. */
  agent_name: string | null;
  /** "name: value" of a label rule; null for a key rule. */
  target_label?: string | null;
}

/** One label pair a limit targets. */
export interface LimitLabelPair {
  labelName: string;
  labelValue: string;
}

/** A key name, or a label pair: the target of a list, a log or a new rule. */
export type LimitTargetRef = string | LimitLabelPair;

function targetQuery(target: LimitTargetRef): Record<string, string> {
  if (typeof target === 'string') return { agent_name: target };
  return { label_name: target.labelName, label_value: target.labelValue };
}

export function getNotificationLogs(target: LimitTargetRef) {
  return fetchJson<NotificationLog[]>('/notifications/logs', targetQuery(target));
}

export function getNotificationRules(target: LimitTargetRef) {
  return fetchJson<NotificationRule[]>('/notifications', targetQuery(target));
}

/** The label limits that can block a key's requests, shown read-only on its Limits tab. */
export function getKeyLabelRules(agentName: string) {
  return fetchJson<NotificationRule[]>('/notifications/label-rules', { agent_name: agentName });
}

export function createNotificationRule(
  data: {
    metric_type: string;
    threshold: number;
    period: string;
    action?: string;
  } & ({ agent_name: string } | { label_name: string; label_value: string }),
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

export function testSavedEmailProvider(to: string) {
  return fetchMutate<{ success: boolean; error?: string }>(
    '/notifications/email-provider/test-saved',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ to }),
    },
  );
}
