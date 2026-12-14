import type {
  ModelDeprecation,
  RoutedModelDeprecation,
} from '../../src/services/api/model-deprecations.js';

/** A deprecation with sensible defaults, as the backend would serve it on 2026-11-27. */
export function deprecation(overrides: Partial<ModelDeprecation> = {}): ModelDeprecation {
  return {
    provider: 'openai',
    model: 'gpt-4o-mini-tts',
    level: 'scheduled',
    outcome: 'fails',
    shutdown_on: '2027-01-06',
    announced_on: null,
    days_until_shutdown: 40,
    replacement: 'Move to gpt-realtime-2.1-mini, recommended by OpenAI.',
    url: 'https://manifest.build/models/openai/gpt-4o-mini-tts/',
    provider_name: 'OpenAI',
    ...overrides,
  };
}

/** A routed deprecation: imminent, primary model of the Standard tier of "Alpha". */
export function routed(overrides: Partial<RoutedModelDeprecation> = {}): RoutedModelDeprecation {
  return {
    ...deprecation({ level: 'imminent', shutdown_on: '2026-12-09', days_until_shutdown: 12 }),
    agent: 'alpha',
    agent_display_name: 'Alpha',
    where: 'tier',
    where_name: 'standard',
    role: 'primary',
    ...overrides,
  };
}
