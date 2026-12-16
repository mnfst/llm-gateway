import {
  alertTargetName,
  consumptionOf,
  describeLimitTarget,
  formatLimitAmount,
  limitTargetKey,
  limitTargetUrl,
  ruleLimitTarget,
} from './limit-target';

const keyTarget = { type: 'agent' as const, agentName: 'demo agent' };
const tagTarget = { type: 'tag' as const, tagName: 'project', tagValue: 'a,b c' };

describe('limit targets', () => {
  it('reads the target of a key rule and of a tag rule', () => {
    expect(
      ruleLimitTarget({
        target_type: 'agent',
        agent_name: 'demo-agent',
        tag_name: null,
        tag_value: null,
      }),
    ).toEqual({ type: 'agent', agentName: 'demo-agent' });
    expect(
      ruleLimitTarget({
        target_type: 'tag',
        agent_name: null,
        tag_name: 'project',
        tag_value: 'website',
      }),
    ).toEqual({ type: 'tag', tagName: 'project', tagValue: 'website' });
  });

  it('describes, names and keys each target', () => {
    expect(describeLimitTarget(keyTarget)).toBe('key demo agent');
    expect(describeLimitTarget(tagTarget)).toBe('project: a,b c');
    expect(alertTargetName(keyTarget)).toBe('demo agent');
    expect(alertTargetName(tagTarget)).toBe('project: a,b c');
    expect(limitTargetKey(keyTarget)).toBe('agent:demo agent');
    expect(limitTargetKey(tagTarget)).toBe('tag:project=a,b c');
  });

  it('links a key to its page or tab, and a tag to its tag page', () => {
    expect(limitTargetUrl('https://app', keyTarget)).toBe('https://app/keys/demo%20agent');
    expect(limitTargetUrl('https://app', keyTarget, 'guardrails')).toBe(
      'https://app/keys/demo%20agent/guardrails',
    );
    expect(limitTargetUrl('https://app', tagTarget)).toBe('https://app/tags/project/a%2Cb%20c');
  });

  it('links "." and ".." to the filtered Requests log (S5-D2)', () => {
    expect(limitTargetUrl('https://app', { type: 'tag', tagName: 'odd', tagValue: '..' })).toBe(
      'https://app/messages?tag.odd=..',
    );
  });

  it('formats amounts in the words of M200', () => {
    expect(formatLimitAmount('cost', 20)).toBe('$20.00');
    expect(formatLimitAmount('cost', 0.0149)).toBe('$0.01');
    expect(formatLimitAmount('tokens', 1_000_000)).toBe('1,000,000 tokens');
    expect(formatLimitAmount('tokens', 1)).toBe('1 token');
  });

  it('reads the consumption of a key or of a tag pair', async () => {
    const rules = {
      getConsumption: jest.fn().mockResolvedValue(3),
      getTagConsumption: jest.fn().mockResolvedValue(7),
    };
    await expect(consumptionOf(rules, 't1', keyTarget, 'tokens', 'a', 'b')).resolves.toBe(3);
    expect(rules.getConsumption).toHaveBeenCalledWith('t1', 'demo agent', 'tokens', 'a', 'b');
    await expect(consumptionOf(rules, 't1', tagTarget, 'cost', 'a', 'b')).resolves.toBe(7);
    expect(rules.getTagConsumption).toHaveBeenCalledWith(
      't1',
      'project',
      'a,b c',
      'cost',
      'a',
      'b',
    );
  });
});
