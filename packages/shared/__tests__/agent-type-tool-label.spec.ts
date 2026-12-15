import {
  AGENT_PLATFORMS,
  TOOL_LABEL_NAME,
  categoryForPlatform,
  validateLabelValue,
  withToolLabel,
} from '../src';

describe('withToolLabel', () => {
  it('names the label tool', () => {
    expect(TOOL_LABEL_NAME).toBe('tool');
  });

  it('adds tool: <platform> to the labels', () => {
    expect(withToolLabel({ team: 'growth' }, 'hermes')).toEqual({ team: 'growth', tool: 'hermes' });
  });

  it('returns a copy of the labels when no platform is given', () => {
    const labels = { team: 'growth' };
    const result = withToolLabel(labels, null);
    expect(result).toEqual(labels);
    expect(result).not.toBe(labels);
    expect(withToolLabel(labels, undefined)).toEqual(labels);
    expect(withToolLabel(labels, '')).toEqual(labels);
  });

  it('keeps a tool the labels already name unless replace is set', () => {
    expect(withToolLabel({ tool: 'mine' }, 'hermes')).toEqual({ tool: 'mine' });
    expect(withToolLabel({ tool: 'openclaw' }, 'hermes', true)).toEqual({ tool: 'hermes' });
  });

  it('does not read an inherited tool property', () => {
    const labels = Object.create({ tool: 'inherited' }) as Record<string, string>;
    expect(withToolLabel(labels, 'codex')).toEqual({ tool: 'codex' });
  });

  it('gives every platform a valid label value', () => {
    for (const platform of AGENT_PLATFORMS) {
      expect(validateLabelValue(platform, TOOL_LABEL_NAME)).toBeNull();
    }
  });
});

describe('categoryForPlatform', () => {
  it('returns the first category that lists the platform', () => {
    expect(categoryForPlatform('openclaw')).toBe('personal');
    expect(categoryForPlatform('n8n')).toBe('automation');
    expect(categoryForPlatform('vercel-ai-sdk')).toBe('app');
    expect(categoryForPlatform('claude-code')).toBe('coding');
    expect(categoryForPlatform('other')).toBe('personal');
  });

  it('reads cURL as an app SDK', () => {
    expect(categoryForPlatform('curl')).toBe('app');
  });

  it('returns null without a known platform', () => {
    expect(categoryForPlatform(null)).toBeNull();
    expect(categoryForPlatform(undefined)).toBeNull();
    expect(categoryForPlatform('')).toBeNull();
    expect(categoryForPlatform('not-a-tool')).toBeNull();
    expect(categoryForPlatform('__proto__')).toBeNull();
  });

  it('gives every platform a category', () => {
    for (const platform of AGENT_PLATFORMS) {
      expect(categoryForPlatform(platform)).not.toBeNull();
    }
  });
});
