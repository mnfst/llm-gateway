import { describe, expect, it } from 'vitest';
import { agentInstructions, ANY_PLATFORM_SENTENCE } from '../../src/services/agent-instructions';

const BASE = 'https://gw.example/v1';
const KEY = 'mnfst_secret';

describe('agentInstructions', () => {
  it('gives the address, the secret and the auto model without a tool', () => {
    const text = agentInstructions(BASE, KEY);
    expect(text).toContain(`Base URL: ${BASE}`);
    expect(text).toContain(`API key: ${KEY}`);
    expect(text).toContain('Model: auto');
    expect(text).not.toContain('For ');
  });

  it("adds the tool's own snippet, filled in", () => {
    const text = agentInstructions(BASE, KEY, 'openclaw');
    expect(text).toContain('For OpenClaw:');
    expect(text).toContain('openclaw config set models.providers.manifest');
    expect(text.split(KEY).length).toBeGreaterThan(2);
  });

  it('keeps the two values alone for a tool with no snippet or an unknown one', () => {
    expect(agentInstructions(BASE, KEY, 'hermes')).not.toContain('For ');
    expect(agentInstructions(BASE, KEY, '__proto__')).not.toContain('For ');
    expect(agentInstructions(BASE, KEY, null)).not.toContain('For ');
  });

  it('exports the sentence of the block', () => {
    expect(ANY_PLATFORM_SENTENCE).toBe('Any OpenAI-compatible platform works with these two values.');
  });
});
