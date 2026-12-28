import { describe, expect, it, vi } from 'vitest';
import type { AvailableModel } from '../../src/services/api.js';
import {
  findResumableAgent,
  isLocalServerConnected,
  isSuccessfulAgentMessage,
  loadOnboardingStart,
  proposeChain,
  plainRequestError,
} from '../../src/pages/welcome-helpers.js';
import { hasOnboardingBeenDone, markOnboardingDone } from '../../src/services/onboarding.js';

const model = (
  provider: string,
  modelName: string,
  quality: number,
  authType: AvailableModel['auth_type'] = 'api_key',
): AvailableModel => ({
  provider,
  model_name: modelName,
  auth_type: authType,
  quality_score: quality,
  input_price_per_token: null,
  output_price_per_token: null,
  context_window: 128_000,
  capability_reasoning: false,
  capability_code: false,
});

describe('isLocalServerConnected', () => {
  const on = [{ provider: 'custom:c1', is_active: true }];

  it('finds the server by the name of its tile', () => {
    expect(isLocalServerConnected('lmstudio', [{ id: 'c1', name: 'lm studio' }], on)).toBe(true);
    expect(isLocalServerConnected('llamacpp', [{ id: 'c1', name: 'llama.cpp' }], on)).toBe(true);
    expect(isLocalServerConnected('llamacpp', [{ id: 'c1', name: 'LM Studio' }], on)).toBe(false);
  });

  it('is false once the server is turned off', () => {
    const off = [{ provider: 'custom:c1', is_active: false }];
    expect(isLocalServerConnected('lmstudio', [{ id: 'c1', name: 'LM Studio' }], off)).toBe(false);
  });

  it('ignores a provider that is not a local server', () => {
    expect(isLocalServerConnected('openai', [{ id: 'c1', name: 'OpenAI' }], on)).toBe(false);
  });
});

describe('proposeChain', () => {
  it('picks the strongest model from each provider, not each credential', () => {
    const chain = proposeChain([
      model('openai', 'gpt-4.1-mini', 80, 'api_key'),
      model('OPENAI', 'gpt-4.1', 96, 'subscription'),
      model('anthropic', 'claude-sonnet-4', 94),
      model('google', 'gemini-2.5-pro', 92),
    ]);

    expect(chain.map((entry) => entry.model_name)).toEqual([
      'gpt-4.1',
      'claude-sonnet-4',
      'gemini-2.5-pro',
    ]);
    expect(new Set(chain.map((entry) => entry.provider.toLowerCase())).size).toBe(3);
  });

  it('limits the default route to one primary and two independent fallbacks', () => {
    const chain = proposeChain([
      model('openai', 'gpt-4.1', 96),
      model('anthropic', 'claude-sonnet-4', 94),
      model('google', 'gemini-2.5-pro', 92),
      model('mistral', 'mistral-large', 90),
    ]);

    expect(chain).toHaveLength(3);
    expect(chain.map((entry) => entry.provider)).toEqual(['openai', 'anthropic', 'google']);
  });

  it('uses the starred Playground model as primary and keeps independent fallbacks', () => {
    const chain = proposeChain(
      [
        model('openai', 'gpt-4.1', 96),
        model('anthropic', 'claude-sonnet-4', 94),
        model('google', 'gemini-2.5-flash', 80),
      ],
      { model: 'gemini-2.5-flash', provider: 'google', authType: 'api_key' },
    );

    expect(chain.map((entry) => entry.model_name)).toEqual([
      'gemini-2.5-flash',
      'gpt-4.1',
      'claude-sonnet-4',
    ]);
  });
});

describe('onboarding activation helpers', () => {
  it('asks whether a key with traffic ever succeeded before calling it activated', async () => {
    // message_count counts failed requests too: a failed test request is not activation.
    const succeeded = new Set(['activated']);
    const hasSuccessfulRequest = vi.fn(async (name: string) => succeeded.has(name));
    expect(
      (
        await findResumableAgent(
          [
            { agent_name: 'activated', message_count: 3 },
            { agent_name: 'failed-test', message_count: 1 },
            { agent_name: 'zero-attempts', message_count: 0 },
          ],
          hasSuccessfulRequest,
        )
      )?.agent_name,
    ).toBe('failed-test');
    // Every key is asked at once, in parallel, not one round trip after another.
    expect(hasSuccessfulRequest.mock.calls.map(([name]) => name)).toEqual([
      'activated',
      'failed-test',
      'zero-attempts',
    ]);
  });

  it('asks a key without traffic in the window too: an older success still activated it', async () => {
    // message_count covers the last 30 days; a key that succeeded before is not resumed.
    const hasSuccessfulRequest = vi.fn(async () => true);
    expect(
      await findResumableAgent([{ agent_name: 'older', message_count: 0 }], hasSuccessfulRequest),
    ).toBeNull();
    expect(hasSuccessfulRequest).toHaveBeenCalledWith('older');
    const neverSucceeded = vi.fn(async () => false);
    expect(
      (await findResumableAgent([{ agent_name: 'fresh', message_count: 0 }], neverSucceeded))
        ?.agent_name,
    ).toBe('fresh');
  });

  it('runs the checks in parallel', async () => {
    let inFlight = 0;
    let peak = 0;
    const hasSuccessfulRequest = vi.fn(async () => {
      inFlight += 1;
      peak = Math.max(peak, inFlight);
      await Promise.resolve();
      inFlight -= 1;
      return true;
    });
    await findResumableAgent(
      [{ agent_name: 'a' }, { agent_name: 'b' }, { agent_name: 'c' }],
      hasSuccessfulRequest,
    );
    expect(peak).toBe(3);
  });

  it('uses has_successful_message when the backend provides it', async () => {
    const hasSuccessfulRequest = vi.fn(async () => true);
    expect(
      (
        await findResumableAgent(
          [
            { agent_name: 'activated', message_count: 3, has_successful_message: true },
            { agent_name: 'failed-attempts', message_count: 1, has_successful_message: false },
            { agent_name: 'no-attempts', message_count: 0, has_successful_message: false },
          ],
          hasSuccessfulRequest,
        )
      )?.agent_name,
    ).toBe('failed-attempts');
    expect(hasSuccessfulRequest).not.toHaveBeenCalled();
  });

  it('does not treat a failed request as activation', () => {
    expect(isSuccessfulAgentMessage({ status: 'failed' })).toBe(false);
    expect(isSuccessfulAgentMessage({ status: 'rate_limited' })).toBe(false);
    expect(isSuccessfulAgentMessage({ status: 'ok' })).toBe(true);
  });

  it('marks onboarding done in local storage', () => {
    const calls: Array<[string, string]> = [];
    vi.stubGlobal('localStorage', {
      setItem: (key: string, value: string) => calls.push([key, value]),
    });

    markOnboardingDone('user-1');

    expect(calls).toEqual([['manifest_onboarding_done_user-1', '1']]);
    vi.unstubAllGlobals();
  });

  it('ignores local storage write failures', () => {
    vi.stubGlobal('localStorage', {
      setItem: () => {
        throw new Error('quota');
      },
    });

    expect(() => markOnboardingDone('user-1')).not.toThrow();
    vi.unstubAllGlobals();
  });

  it('hasOnboardingBeenDone returns true after markOnboardingDone', () => {
    const store = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      setItem: (k: string, v: string) => store.set(k, v),
      getItem: (k: string) => store.get(k) ?? null,
    });

    expect(hasOnboardingBeenDone('user-2')).toBe(false);
    markOnboardingDone('user-2');
    expect(hasOnboardingBeenDone('user-2')).toBe(true);
    expect(hasOnboardingBeenDone('user-3')).toBe(false);
    vi.unstubAllGlobals();
  });

  it('hasOnboardingBeenDone returns false when localStorage throws', () => {
    vi.stubGlobal('localStorage', {
      getItem: () => {
        throw new Error('unavailable');
      },
    });

    expect(hasOnboardingBeenDone('user-4')).toBe(false);
    vi.unstubAllGlobals();
  });
});

describe('loadOnboardingStart', () => {
  const created = {
    agent: {
      id: 'a1',
      name: 'default',
      display_name: 'default',
      agent_category: null,
      agent_platform: null,
      tags: {},
    },
    apiKey: 'mnfst_secret',
  } as const;

  it('starts from the key ensure-default created, without listing keys', async () => {
    const listAgents = vi.fn();
    const start = await loadOnboardingStart({
      ensureDefaultKey: async () => created,
      listAgents,
      hasSuccessfulRequest: async () => false,
    });
    expect(start).toEqual({ ensured: created, candidate: null });
    expect(listAgents).not.toHaveBeenCalled();
  });

  it('resumes the newest key without a successful request', async () => {
    const start = await loadOnboardingStart({
      ensureDefaultKey: async () => ({ agent: null }),
      listAgents: async () => ({ agents: [{ agent_name: 'failed-test', message_count: 1 }] }),
      hasSuccessfulRequest: async () => false,
    });
    expect(start.candidate?.agent_name).toBe('failed-test');
  });

  it('finds nothing to resume when the list carries no keys', async () => {
    const start = await loadOnboardingStart({
      ensureDefaultKey: async () => ({ agent: null }),
      listAgents: async () => ({}),
      hasSuccessfulRequest: async () => false,
    });
    expect(start.candidate).toBeNull();
  });

  it('rejects when ensure-default fails, rather than reading the error as "no key"', async () => {
    const listAgents = vi.fn();
    await expect(
      loadOnboardingStart({
        ensureDefaultKey: () => Promise.reject(new Error('Internal server error')),
        listAgents,
        hasSuccessfulRequest: async () => false,
      }),
    ).rejects.toThrow('Internal server error');
    expect(listAgents).not.toHaveBeenCalled();
  });
});

describe('plainRequestError', () => {
  it("reads the message out of a provider's JSON error body", () => {
    expect(
      plainRequestError(JSON.stringify({ error: { message: 'Incorrect API key provided.' } })),
    ).toBe('Incorrect API key provided.');
    expect(plainRequestError(JSON.stringify({ error: 'model not found' }))).toBe('model not found');
    expect(plainRequestError(JSON.stringify({ message: 'Overloaded' }))).toBe('Overloaded');
  });

  it('keeps any other text as it is', () => {
    expect(plainRequestError('[🦚 Manifest M100] No openai API key yet.')).toBe(
      '[🦚 Manifest M100] No openai API key yet.',
    );
    expect(plainRequestError(JSON.stringify({ error: { code: 1 } }))).toBe('{"error":{"code":1}}');
    expect(plainRequestError('null')).toBe('null');
    expect(plainRequestError(null)).toBeNull();
    expect(plainRequestError('')).toBeNull();
  });
});
