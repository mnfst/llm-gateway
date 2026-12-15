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
const labelTarget = { type: 'label' as const, labelName: 'project', labelValue: 'a,b c' };

describe('limit targets', () => {
  it('reads the target of a key rule and of a label rule', () => {
    expect(
      ruleLimitTarget({
        target_type: 'agent',
        agent_name: 'demo-agent',
        label_name: null,
        label_value: null,
      }),
    ).toEqual({ type: 'agent', agentName: 'demo-agent' });
    expect(
      ruleLimitTarget({
        target_type: 'label',
        agent_name: null,
        label_name: 'project',
        label_value: 'website',
      }),
    ).toEqual({ type: 'label', labelName: 'project', labelValue: 'website' });
  });

  it('describes, names and keys each target', () => {
    expect(describeLimitTarget(keyTarget)).toBe('key demo agent');
    expect(describeLimitTarget(labelTarget)).toBe('project: a,b c');
    expect(alertTargetName(keyTarget)).toBe('demo agent');
    expect(alertTargetName(labelTarget)).toBe('project: a,b c');
    expect(limitTargetKey(keyTarget)).toBe('agent:demo agent');
    expect(limitTargetKey(labelTarget)).toBe('label:project=a,b c');
  });

  it('links a key to its page or tab, and a label to its label page', () => {
    expect(limitTargetUrl('https://app', keyTarget)).toBe('https://app/keys/demo%20agent');
    expect(limitTargetUrl('https://app', keyTarget, 'guardrails')).toBe(
      'https://app/keys/demo%20agent/guardrails',
    );
    expect(limitTargetUrl('https://app', labelTarget)).toBe('https://app/labels/project/a%2Cb%20c');
  });

  it('links "." and ".." to the filtered Requests log (S5-D2)', () => {
    expect(
      limitTargetUrl('https://app', { type: 'label', labelName: 'odd', labelValue: '..' }),
    ).toBe('https://app/messages?label.odd=..');
  });

  it('formats amounts in the words of M200', () => {
    expect(formatLimitAmount('cost', 20)).toBe('$20.00');
    expect(formatLimitAmount('cost', 0.0149)).toBe('$0.01');
    expect(formatLimitAmount('tokens', 1_000_000)).toBe('1,000,000 tokens');
    expect(formatLimitAmount('tokens', 1)).toBe('1 token');
  });

  it('reads the consumption of a key or of a label pair', async () => {
    const rules = {
      getConsumption: jest.fn().mockResolvedValue(3),
      getLabelConsumption: jest.fn().mockResolvedValue(7),
    };
    await expect(consumptionOf(rules, 't1', keyTarget, 'tokens', 'a', 'b')).resolves.toBe(3);
    expect(rules.getConsumption).toHaveBeenCalledWith('t1', 'demo agent', 'tokens', 'a', 'b');
    await expect(consumptionOf(rules, 't1', labelTarget, 'cost', 'a', 'b')).resolves.toBe(7);
    expect(rules.getLabelConsumption).toHaveBeenCalledWith(
      't1',
      'project',
      'a,b c',
      'cost',
      'a',
      'b',
    );
  });
});
