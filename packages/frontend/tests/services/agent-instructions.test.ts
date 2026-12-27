import { describe, expect, it } from 'vitest';
import { agentInstructions, ANY_PLATFORM_SENTENCE } from '../../src/services/agent-instructions';

const BASE = 'https://gw.example/v1';
const KEY = 'mnfst_secret';

describe('agentInstructions', () => {
  it('gives the address, the key and the auto model without a platform', () => {
    const text = agentInstructions(BASE, KEY);
    expect(text.split('\n')[0]).toBe('Use this Manifest LLM gateway for model inference.');
    expect(text).toContain(`Gateway URL: ${BASE}`);
    expect(text).toContain(`API key: ${KEY}`);
    expect(text).toContain('Model: auto');
    expect(text).not.toContain('To set up ');
  });

  it('says how to authenticate and lists the four endpoints', () => {
    const text = agentInstructions(BASE, KEY);
    expect(text).toContain(`Authorization: Bearer ${KEY}`);
    expect(text).toContain(`- POST ${BASE}/chat/completions (OpenAI Chat Completions)`);
    expect(text).toContain(`- POST ${BASE}/responses (OpenAI Responses)`);
    expect(text).toContain(`- POST ${BASE}/messages (Anthropic Messages)`);
    expect(text).toContain(`- GET ${BASE}/models (models this key can use)`);
  });

  it('gives an Anthropic SDK the address without /v1', () => {
    expect(agentInstructions(BASE, KEY)).toContain('give it https://gw.example as its base URL');
    expect(agentInstructions('https://gw.example/v1/', KEY)).toContain(
      'give it https://gw.example as its base URL',
    );
  });

  it('ends with the check request and the docs link', () => {
    const lines = agentInstructions(BASE, KEY, 'openclaw').split('\n');
    expect(lines.at(-2)).toBe('After the setup, send one short request to check the connection.');
    expect(lines.at(-1)).toBe('Docs: https://manifest.build/llm-gateway/docs');
  });

  it("adds the platform's own snippet, filled in, with what to do with it", () => {
    const text = agentInstructions(BASE, KEY, 'openclaw');
    expect(text).toContain('To set up OpenClaw: Run these commands:');
    expect(text).toContain('openclaw config set models.providers.manifest');
    expect(agentInstructions(BASE, KEY, 'nanobot')).toContain(
      'To set up Nanobot: Merge this into ~/.nanobot/config.json.',
    );
    expect(agentInstructions(BASE, KEY, 'claude-code')).toContain(
      'To set up Claude Code: Merge this into ~/.claude/settings.json, then restart Claude Code:',
    );
  });

  it('adds no extra line to a snippet that says where it goes', () => {
    const text = agentInstructions(BASE, KEY, 'codex');
    expect(text).toContain('To set up Codex:\n# Add to ~/.codex/config.toml');
  });

  it('keeps the general text alone for a platform with no snippet or an unknown one', () => {
    expect(agentInstructions(BASE, KEY, 'hermes')).not.toContain('To set up ');
    expect(agentInstructions(BASE, KEY, '__proto__')).not.toContain('To set up ');
    expect(agentInstructions(BASE, KEY, null)).not.toContain('To set up ');
  });

  it('says to set up the main agent only where sub-agents share its config', () => {
    const hint = 'Set this up once, on the main agent only.';
    expect(agentInstructions(BASE, KEY, 'openclaw')).toContain(hint);
    expect(agentInstructions(BASE, KEY, 'hermes')).toContain(hint);
    expect(agentInstructions(BASE, KEY, 'codex')).not.toContain(hint);
    expect(agentInstructions(BASE, KEY)).not.toContain(hint);
  });

  it('exports the sentence of the block', () => {
    expect(ANY_PLATFORM_SENTENCE).toBe(
      'Any OpenAI-compatible platform works with these two values.',
    );
  });
});
