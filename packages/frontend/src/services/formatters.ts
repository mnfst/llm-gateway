/**
 * Format large numbers with suffix (1.2k, 304.3k, 1.2M).
 *
 * The one-decimal rounding decides the unit: 999,950 rounds to 1000k, so it is
 * shown as 1M, and a value that rounds to a whole number (1,001 → 1.0k) drops
 * the trailing ".0".
 */
export function formatNumber(n: number): string {
  n = Number(n);
  if (n >= 999_950) return `${Number((n / 1_000_000).toFixed(1))}M`;
  if (n >= 1_000) return `${Number((n / 1_000).toFixed(1))}k`;
  return n.toString();
}

/**
 * Format a USD cost value (e.g., $6.18, $17.50).
 * Returns null for negative costs (invalid/unknown pricing).
 * Returns "< $0.01" for small sub-cent positive costs to avoid misleading "$0.00".
 */
export function formatCost(n: number): string | null {
  n = Number(n);
  if (!Number.isFinite(n) || n < 0) return null;
  if (n > 0 && n < 0.01) return '< $0.01';
  return `$${n.toFixed(2)}`;
}

/**
 * What a use cost, for a table cell. A subscription or a local model costs no
 * dollars; an amount nobody knows is a dash, never $0.00.
 */
export function costLabel(cost: number | null | undefined, authType?: string | null): string {
  if (authType === 'subscription') return 'Included';
  if (authType === 'local') return 'Local';
  return cost == null ? '\u2014' : (formatCost(cost) ?? '\u2014');
}

/** What `costLabel` leaves out: a tiny amount in full, or why there is none. */
export function costTitle(
  cost: number | null | undefined,
  authType?: string | null,
): string | undefined {
  if (authType === 'subscription') return 'Included in subscription';
  if (authType === 'local') return 'Runs on your own server';
  if (cost == null) return 'Cost unknown';
  const amount = Number(cost);
  return amount > 0 && amount < 0.01 ? `$${amount.toFixed(6)}` : undefined;
}

/**
 * Format a per-request subscription quota burn rate (e.g. OpenCode Go's
 * docs-attributed USD per call) as a compact included-plan label. Returns null
 * for a missing, zero, or negative value so callers fall back to a flat-fee label.
 */
export function formatPerRequestCost(cost: number | null | undefined): string | null {
  if (cost == null) return null;
  const n = Number(cost);
  if (!Number.isFinite(n) || n <= 0) return null;
  if (n < 0.0001) return 'Included (< $0.0001 quota/req)';
  return `Included ($${n.toFixed(4)} quota/req)`;
}

/** The cost of one attempt in full: `costLabel` with four digits, and the quota a plan charged. */
export function attemptCost(cost: number | null | undefined, authType?: string | null): string {
  if (authType === 'subscription') return formatPerRequestCost(cost) ?? 'Included';
  if (authType === 'local' || cost == null || cost < 0) return costLabel(cost, authType);
  return cost > 0 && cost < 0.0001 ? '< $0.0001' : `$${cost.toFixed(4)}`;
}

/**
 * Format a trend percentage (e.g., +18%, -7%).
 */
export function formatTrend(pct: number): string {
  const sign = pct >= 0 ? '+' : '';
  return `${sign}${Math.round(pct)}%`;
}

/**
 * Format a timestamp to a date + time string (e.g., Feb 27, 09:22:41).
 */
export function formatTime(ts: string): string {
  const normalized = ts.replace(' ', 'T');
  const d = new Date(normalized.endsWith('Z') ? normalized : normalized + 'Z');
  if (Number.isNaN(d.getTime())) return '—';
  const date = d.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
  });
  const time = d.toLocaleTimeString('en-US', {
    hour12: false,
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
  return `${date}, ${time}`;
}

/**
 * Map an error_origin to a user-facing label. Manifest-originated errors
 * (config/policy/internal) are labelled as Manifest's own so they read
 * distinctly from a provider's failure.
 */
const ERROR_ORIGIN_LABELS: Record<string, string> = {
  provider: 'Provider',
  transport: 'Transport',
  config: 'Manifest · Setup',
  // policy = a Manifest software limit (spend/token guardrail) was hit — labelled
  // "Limit" so it reads distinctly from a provider rate limit.
  policy: 'Manifest · Limit',
  internal: 'Manifest · Internal',
  // request = the caller's own payload was refused before routing. Not the
  // operator's setup, not a Manifest bug, and never a provider failure.
  request: 'Manifest · Bad request',
};

export function formatErrorOrigin(origin: string | null | undefined): string | null {
  if (!origin) return null;
  return ERROR_ORIGIN_LABELS[origin] ?? origin;
}

/** Map an error_class to a user-facing label. */
const ERROR_CLASS_LABELS: Record<string, string> = {
  rate_limit: 'Rate limit',
  auth: 'Authentication',
  invalid_request: 'Invalid request',
  not_found: 'Not found',
  payload_too_large: 'Payload too large',
  billing: 'Billing',
  server_error: 'Server error',
  client_error: 'Client error',
  timeout: 'Timeout',
  network: 'Network',
  no_provider: 'No provider configured',
  no_provider_key: 'Missing API key',
  subscription_credentials_unusable: 'Subscription credentials',
  limit_exceeded: 'Limit exceeded',
  plan_request_limit_exceeded: 'Plan request limit',
  internal: 'Internal error',
};

export function formatErrorClass(errorClass: string | null | undefined): string | null {
  if (!errorClass) return null;
  return ERROR_CLASS_LABELS[errorClass] ?? errorClass.replace(/_/g, ' ');
}

/**
 * Format a duration in milliseconds (e.g., "423ms", "1.2s").
 */
export function formatDuration(ms: number): string {
  ms = Number(ms);
  if (ms < 1000) return `${ms}ms`;
  return `${(ms / 1000).toFixed(1)}s`;
}

/**
 * Deterministic color for custom provider avatars based on name.
 */
const CUSTOM_PROVIDER_COLORS = [
  '#2430F0', // indigo
  '#FF006E', // pink
  '#F0953A', // amber
  '#00CECB', // emerald
  '#3b82f6', // blue
  '#942FFA', // violet
  '#E44B4D', // red
  '#14b8a6', // teal
  '#ECBD23', // orange
  '#24BAF0', // cyan
];

export function customProviderColor(name: string): string {
  let hash = 0;
  for (let i = 0; i < name.length; i++) {
    hash = (hash * 31 + name.charCodeAt(i)) | 0;
  }
  return CUSTOM_PROVIDER_COLORS[Math.abs(hash) % CUSTOM_PROVIDER_COLORS.length]!;
}

export function formatTimeAgo(ts: string | null | undefined): string | null {
  if (!ts) return null;
  const normalized = ts.replace(' ', 'T');
  const d = new Date(normalized.endsWith('Z') ? normalized : normalized + 'Z');
  const diffMs = Date.now() - d.getTime();
  if (!Number.isFinite(diffMs) || diffMs < 0) return null;
  const diffSec = Math.floor(diffMs / 1000);
  if (diffSec < 45) return 'Just now';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDays = Math.floor(diffHr / 24);
  if (diffDays === 1) return 'Yesterday';
  if (diffDays < 7) return `${diffDays}d ago`;
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}
