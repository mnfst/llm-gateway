import { describe, expect, it } from 'vitest';
import { readableModelName } from '../../src/services/model-name';

describe('readableModelName', () => {
  it.each([
    ['claude-sonnet-5-5', 'Claude Sonnet 5.5'],
    ['claude-3-5-sonnet', 'Claude 3.5 Sonnet'],
    ['claude-haiku-4-5-20251001', 'Claude Haiku 4.5 20251001'],
    ['mistral-5-0-flash', 'Mistral 5.0 Flash'],
    ['gpt-6-astra', 'GPT-6 Astra'],
    ['glm-5.3', 'GLM-5.3'],
    ['deepseek-v4-pro', 'DeepSeek V4 Pro'],
    ['MiniMax-M2.5-highspeed', 'MiniMax M2.5 Highspeed'],
    ['qwen3-235b-a22b-2507', 'Qwen3 235B A22B 2507'],
  ])('writes %s as %s', (slug, name) => {
    expect(readableModelName(slug)).toBe(name);
  });

  it.each([
    ['qwen3.7-max-2026-05-20', 'Qwen3.7 Max 2026-05-20'],
    ['gemini-2.5-pro-preview-05-06', 'Gemini 2.5 Pro Preview 05 06'],
    ['command-r-08-2024', 'Command R 08 2024'],
  ])('does not read the date of %s as a version', (slug, name) => {
    expect(readableModelName(slug)).toBe(name);
  });
});
