import {
  AGENT_PLATFORMS,
  TOOL_LABEL_NAME,
  applyToolLabel,
  toolLabelSkippedNotice,
  categoryForPlatform,
  platformFromToolLabel,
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

describe('applyToolLabel (LEAD-D22)', () => {
  const tenLabels = Object.fromEntries(Array.from({ length: 10 }, (_, i) => [`n${i}`, 'v']));

  it('adds the tool label with no notice while the key has room', () => {
    expect(applyToolLabel({ team: 'growth' }, 'hermes')).toEqual({
      labels: { team: 'growth', tool: 'hermes' },
      notice: null,
    });
  });

  it('skips the label of an 11th tool and says so', () => {
    const result = applyToolLabel(tenLabels, 'hermes');
    expect(result.labels).toEqual(tenLabels);
    expect(result.labels).not.toBe(tenLabels);
    expect(result.notice).toBe(
      'The key already holds 10 labels, so it does not get the label tool: hermes.',
    );
    expect(toolLabelSkippedNotice('codex')).toBe(
      'The key already holds 10 labels, so it does not get the label tool: codex.',
    );
  });

  it('moves a tool label on a full key, since that adds no label', () => {
    const full = { ...Object.fromEntries(Object.entries(tenLabels).slice(0, 9)), tool: 'openclaw' };
    expect(applyToolLabel(full, 'hermes', true)).toEqual({
      labels: { ...full, tool: 'hermes' },
      notice: null,
    });
  });

  it('gives no notice without a platform', () => {
    expect(applyToolLabel(tenLabels, undefined)).toEqual({ labels: tenLabels, notice: null });
  });
});

describe('platformFromToolLabel', () => {
  it('answers the platform a known tool label names', () => {
    expect(platformFromToolLabel({ team: 'growth', tool: 'claude-code' })).toBe('claude-code');
  });

  it('answers null for an unknown tool value, which is only a label', () => {
    expect(platformFromToolLabel({ tool: 'cursor' })).toBeNull();
    expect(platformFromToolLabel({ tool: 'Claude Code' })).toBeNull();
  });

  it('answers null without a tool label or labels', () => {
    expect(platformFromToolLabel({ team: 'growth' })).toBeNull();
    expect(platformFromToolLabel({})).toBeNull();
    expect(platformFromToolLabel(null)).toBeNull();
    expect(platformFromToolLabel(undefined)).toBeNull();
  });

  it('ignores a tool read from the object prototype', () => {
    expect(platformFromToolLabel(Object.create({ tool: 'codex' }))).toBeNull();
  });
});
