import { describe, expect, it } from 'vitest';
import { buildDeprecationNotifications } from '../../src/services/model-deprecation-notifications.js';
import { routed } from './model-deprecation-fixtures.js';

describe('buildDeprecationNotifications', () => {
  it('describes an imminent primary model and links to where the model is changed', () => {
    expect(buildDeprecationNotifications([routed({ agent: 'my agent' })])).toEqual([
      {
        key: 'deprecation|my agent|openai|gpt-4o-mini-tts|imminent',
        // A complexity tier is only on the former Routing page.
        href: '/keys/my%20agent/routing/legacy',
        model: 'gpt-4o-mini-tts',
        text: " retires in 12 days. It is the primary model of Alpha's Standard tier.",
      },
    ]);
  });

  it('links the default route and the custom tiers to the Routing tab, the rest to the former page', () => {
    const hrefs = buildDeprecationNotifications([
      routed({ model: 'm1', where_name: 'default', days_until_shutdown: 1 }),
      routed({ model: 'm2', where: 'header', where_name: 'Premium', days_until_shutdown: 2 }),
      routed({ model: 'm3', where: 'specificity', where_name: 'coding', days_until_shutdown: 3 }),
      routed({ model: 'm4', where_name: 'simple', days_until_shutdown: 4 }),
    ]).map((item) => item.href);

    expect(hrefs).toEqual([
      '/keys/alpha/routing',
      '/keys/alpha/routing',
      '/keys/alpha/routing/legacy',
      '/keys/alpha/routing/legacy',
    ]);
  });

  it('ignores levels that are not urgent', () => {
    const quiet = (['scheduled', 'deprecated', 'redirected'] as const).map((level) =>
      routed({ level }),
    );

    expect(buildDeprecationNotifications(quiet)).toEqual([]);
  });

  it('says when a retired model was shut down', () => {
    const [item] = buildDeprecationNotifications([
      routed({ level: 'retired', shutdown_on: '2026-10-01', days_until_shutdown: -57 }),
    ]);

    expect(item?.text).toBe(
      " was retired on Oct 1, 2026. It is the primary model of Alpha's Standard tier.",
    );
    expect(item?.key).toBe('deprecation|alpha|openai|gpt-4o-mini-tts|retired');
  });

  it('copes with a missing date', () => {
    const texts = buildDeprecationNotifications([
      routed({ level: 'retired', shutdown_on: null, days_until_shutdown: null }),
      routed({ model: 'other', shutdown_on: null, days_until_shutdown: null }),
    ]).map((item) => item.text);

    expect(texts).toEqual([
      " was retired. It is the primary model of Alpha's Standard tier.",
      " retires soon. It is the primary model of Alpha's Standard tier.",
    ]);
  });

  it('names fallbacks, task tiers, custom tiers and unknown places', () => {
    const texts = buildDeprecationNotifications([
      routed({ model: 'm1', role: 'fallback', where_name: 'default', days_until_shutdown: 1 }),
      routed({ model: 'm2', where: 'specificity', where_name: 'coding', days_until_shutdown: 2 }),
      routed({ model: 'm3', where: 'specificity', where_name: 'new_task', days_until_shutdown: 3 }),
      routed({ model: 'm4', where: 'header', where_name: 'Premium', days_until_shutdown: 4 }),
      routed({ model: 'm5', where_name: 'legacy', days_until_shutdown: 5 }),
    ]).map((item) => item.text);

    expect(texts).toEqual([
      " retires tomorrow. It is a fallback of Alpha's Default tier.",
      " retires in 2 days. It is the primary model of Alpha's Coding task tier.",
      " retires in 3 days. It is the primary model of Alpha's new_task task tier.",
      " retires in 4 days. It is the primary model of Alpha's Premium custom tier.",
      " retires in 5 days. It is the primary model of Alpha's legacy tier.",
    ]);
  });

  it('gives one line per key, provider, model and level, led by the primary use', () => {
    const items = buildDeprecationNotifications([
      routed({ role: 'fallback', where_name: 'default' }),
      routed({ role: 'primary', where: 'header', where_name: 'Premium' }),
      routed({ role: 'primary', where_name: 'complex' }),
      routed({ agent: 'beta', agent_display_name: 'Beta', role: 'fallback' }),
      routed({ agent: 'beta', agent_display_name: 'Beta', role: 'fallback', where_name: 'simple' }),
      routed({ provider: 'OpenRouter' }),
    ]);

    expect(items.map((item) => [item.key, item.text])).toEqual([
      [
        'deprecation|alpha|openai|gpt-4o-mini-tts|imminent',
        " retires in 12 days. It is the primary model of Alpha's Premium custom tier, and is used in 2 more places.",
      ],
      [
        'deprecation|beta|openai|gpt-4o-mini-tts|imminent',
        " retires in 12 days. It is a fallback of Beta's Standard tier, and is used in 1 more place.",
      ],
      [
        'deprecation|alpha|openrouter|gpt-4o-mini-tts|imminent',
        " retires in 12 days. It is the primary model of Alpha's Standard tier.",
      ],
    ]);
  });

  it('keeps one line for a provider routed under its id and under an alias', () => {
    const items = buildDeprecationNotifications([
      routed({ provider: 'gemini', model: 'gemini-2.0-flash' }),
      routed({ provider: 'google', model: 'gemini-2.0-flash', where_name: 'simple' }),
    ]);

    expect(items.map((item) => item.key)).toEqual([
      'deprecation|alpha|gemini|gemini-2.0-flash|imminent',
    ]);
    expect(items[0]?.text).toContain('used in 1 more place');
  });

  it('lists retired models first, then the closest shutdown', () => {
    const models = buildDeprecationNotifications([
      routed({ model: 'in-20', days_until_shutdown: 20 }),
      routed({ model: 'no-date', days_until_shutdown: null }),
      routed({ model: 'gone', level: 'retired', days_until_shutdown: -3 }),
      routed({ model: 'in-2', days_until_shutdown: 2 }),
    ]).map((item) => item.model);

    expect(models).toEqual(['gone', 'in-2', 'in-20', 'no-date']);
  });
});
