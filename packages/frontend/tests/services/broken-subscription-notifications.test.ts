import { describe, expect, it } from 'vitest';
import { buildSubscriptionNotifications } from '../../src/services/broken-subscription-notifications.js';

const connection = (over: Record<string, string> = {}) => ({
  id: 'conn-1',
  provider: 'openai',
  label: 'Default',
  failed_at: '2027-01-02T10:00:00.000Z',
  ...over,
});

describe('buildSubscriptionNotifications', () => {
  it('names the provider, says what to do and links to the connection', () => {
    expect(buildSubscriptionNotifications([connection()])).toEqual([
      {
        key: 'subscription|conn-1|2027-01-02T10:00:00.000Z',
        href: '/providers/connections/conn-1',
        title: 'OpenAI subscription',
        text: ' can no longer sign in, so requests through it fail. Disconnect it, then sign in again.',
      },
    ]);
  });

  it('adds the name the account gave the connection', () => {
    const [item] = buildSubscriptionNotifications([connection({ label: 'Work' })]);
    expect(item.title).toBe('OpenAI subscription (Work)');
  });

  it('falls back to the provider id for a provider it has no name for', () => {
    const [item] = buildSubscriptionNotifications([connection({ provider: 'acme-ai' })]);
    expect(item.title).toBe('acme-ai subscription');
  });

  it('keeps the order it is given and reads a later failure as a new line', () => {
    const items = buildSubscriptionNotifications([
      connection({ id: 'a b', provider: 'anthropic' }),
      connection({ failed_at: '2027-01-03T08:00:00.000Z' }),
    ]);
    expect(items.map((item) => item.key)).toEqual([
      'subscription|a b|2027-01-02T10:00:00.000Z',
      'subscription|conn-1|2027-01-03T08:00:00.000Z',
    ]);
    expect(items[0].href).toBe('/providers/connections/a%20b');
    expect(buildSubscriptionNotifications([])).toEqual([]);
  });
});
