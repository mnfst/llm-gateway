import { formatTag, TAG_FILTER_PARAM_PREFIX } from 'manifest-shared';
import type { NotificationRule } from '../entities/notification-rule.entity';
import type { NotificationRulesService } from './services/notification-rules.service';

/** What a limit counts: one key, or every request that carried one tag pair (C6). */
export type LimitTarget =
  { type: 'agent'; agentName: string } | { type: 'tag'; tagName: string; tagValue: string };

/** The target of a rule row. */
export function ruleLimitTarget(
  rule: Pick<NotificationRule, 'target_type' | 'agent_name' | 'tag_name' | 'tag_value'>,
): LimitTarget {
  if (rule.target_type === 'tag') {
    return { type: 'tag', tagName: rule.tag_name!, tagValue: rule.tag_value! };
  }
  return { type: 'agent', agentName: rule.agent_name! };
}

/** "key <name>" or "<name>: <value>", the {target} of M200 and of the emails. */
export function describeLimitTarget(target: LimitTarget): string {
  return target.type === 'agent'
    ? `key ${target.agentName}`
    : formatTag(target.tagName, target.tagValue);
}

/** The name an email subject and heading print: the key's name, or "name: value" (S6-D8). */
export function alertTargetName(target: LimitTarget): string {
  return target.type === 'agent' ? target.agentName : formatTag(target.tagName, target.tagValue);
}

/** A stable key for one target, to compute its consumption once per check. */
export function limitTargetKey(target: LimitTarget): string {
  return target.type === 'agent'
    ? `agent:${target.agentName}`
    : `tag:${target.tagName}=${target.tagValue}`;
}

/**
 * The dashboard page of a target: the key (with an optional tab), or the tag
 * page. A value that is exactly "." or ".." cannot be a path segment, so it
 * opens the Requests log filtered on the pair instead, as the dashboard does
 * (S5-D2).
 */
export function limitTargetUrl(
  baseUrl: string,
  target: LimitTarget,
  keySection?: 'guardrails',
): string {
  if (target.type === 'agent') {
    const suffix = keySection ? `/${keySection}` : '';
    return `${baseUrl}/keys/${encodeURIComponent(target.agentName)}${suffix}`;
  }
  const { tagName, tagValue } = target;
  if (tagValue === '.' || tagValue === '..') {
    const query = new URLSearchParams({ [`${TAG_FILTER_PARAM_PREFIX}${tagName}`]: tagValue });
    return `${baseUrl}/messages?${query.toString()}`;
  }
  return `${baseUrl}/tags/${encodeURIComponent(tagName)}/${encodeURIComponent(tagValue)}`;
}

/** "$20.00" or "1,000,000 tokens": a threshold or a usage in the words of M200. */
export function formatLimitAmount(metric: 'tokens' | 'cost', amount: number): string {
  const value = Number(amount);
  if (metric === 'cost') {
    return `$${value.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  }
  const tokens = value.toLocaleString('en-US', { maximumFractionDigits: 0 });
  return `${tokens} ${tokens === '1' ? 'token' : 'tokens'}`;
}

/** The consumption of one target over one period: its key's, or its tag pair's (C7). */
export function consumptionOf(
  rules: Pick<NotificationRulesService, 'getConsumption' | 'getTagConsumption'>,
  tenantId: string,
  target: LimitTarget,
  metric: 'tokens' | 'cost',
  periodStart: string,
  periodEnd: string,
): Promise<number> {
  if (target.type === 'tag') {
    return rules.getTagConsumption(
      tenantId,
      target.tagName,
      target.tagValue,
      metric,
      periodStart,
      periodEnd,
    );
  }
  return rules.getConsumption(tenantId, target.agentName, metric, periodStart, periodEnd);
}
