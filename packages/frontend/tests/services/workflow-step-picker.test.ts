import { describe, expect, it, vi } from 'vitest';
import { createRoot } from 'solid-js';
import { createDefaultWorkflow, createPrivacyWorkflow } from 'manifest-shared';
import { createStepPicker } from '../../src/services/workflow-step-picker';

const route = { provider: 'openai', authType: 'api_key' as const, model: 'gpt-x' };

function mount(draft = createPrivacyWorkflow({ standard: null, private: route })) {
  const change = vi.fn();
  const picker = createRoot(() => createStepPicker({ draft: () => draft, change }));
  return { picker, change };
}

describe('createStepPicker', () => {
  it('opens for one step, under an id no tier can have', () => {
    const { picker } = mount();
    expect(picker.stepId()).toBeNull();
    expect(picker.tierId()).toBe('workflow-step:');
    picker.open('private');
    expect(picker.stepId()).toBe('private');
    expect(picker.tierId()).toBe('workflow-step:private');
    expect(picker.tiers()).toEqual([
      expect.objectContaining({ tier: 'workflow-step:private', override_route: route }),
    ]);
    picker.close();
    expect(picker.stepId()).toBeNull();
  });

  it('shows no current model for a step that has none, or that is not a model', () => {
    const { picker } = mount();
    picker.open('standard');
    expect(picker.tiers()[0]!.override_route).toBeNull();
    picker.open('already-private');
    expect(picker.tiers()[0]!.override_route).toBeNull();
    picker.open('missing');
    expect(picker.tiers()[0]!.override_route).toBeNull();
  });

  it('gives the chosen model to the step and closes', () => {
    const { picker, change } = mount();
    picker.open('standard');
    picker.choose('workflow-step:standard', 'claude', 'anthropic', 'subscription');
    expect(change).toHaveBeenCalledWith('standard', {
      route: { provider: 'anthropic', authType: 'subscription', model: 'claude', keyLabel: null },
      source: 'model',
    });
    expect(picker.stepId()).toBeNull();
    picker.open('standard');
    picker.choose('workflow-step:standard', 'gpt', 'openai');
    expect(change).toHaveBeenLastCalledWith(
      'standard',
      expect.objectContaining({ route: expect.objectContaining({ authType: 'api_key' }) }),
    );
  });

  it('changes nothing when the step is not a model, or when no draft is loaded', () => {
    const { picker, change } = mount(createDefaultWorkflow());
    picker.open('request');
    picker.choose('workflow-step:request', 'gpt', 'openai');
    expect(change).not.toHaveBeenCalled();
    const empty = vi.fn();
    const none = createRoot(() => createStepPicker({ draft: () => null, change: empty }));
    none.open('x');
    expect(none.tiers()[0]!.override_route).toBeNull();
  });
});
