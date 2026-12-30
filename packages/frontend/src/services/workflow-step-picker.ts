import { createSignal } from 'solid-js';
import type { AuthType, ModelRoute, WorkflowDefinition, WorkflowNode } from 'manifest-shared';
import type { TierAssignment } from './api.js';

const PICKER_PREFIX = 'workflow-step:';

/** What the picker needs of the editor: the draft, and a way to change a step. */
interface PickerEditor {
  draft: () => WorkflowDefinition | null;
  change: (id: string, patch: Partial<WorkflowNode>) => void;
}

/**
 * The model picker, opened for one step at a time. The picker marks the current
 * model of a "tier": it is given one for the step being edited, under a
 * prefixed id so a step can never be mistaken for a real tier.
 */
export function createStepPicker(editor: PickerEditor) {
  const [stepId, setStepId] = createSignal<string | null>(null);
  const tierId = () => `${PICKER_PREFIX}${stepId() ?? ''}`;
  const step = () => editor.draft()?.nodes.find((n) => n.id === stepId());
  const tiers = (): TierAssignment[] => {
    const node = step();
    const route: ModelRoute | null = node && 'route' in node ? node.route : null;
    return [
      {
        id: tierId(),
        agent_id: '',
        tier: tierId(),
        override_route: route,
        auto_assigned_route: null,
        fallback_routes: null,
        updated_at: '',
      },
    ];
  };
  const choose = (tier: string, model: string, provider: string, authType?: AuthType) => {
    const route = { provider, authType: authType ?? 'api_key', model, keyLabel: null };
    const node = step();
    const id = tier.slice(PICKER_PREFIX.length);
    if (node?.type === 'inference') editor.change(id, { route, source: 'model' });
    setStepId(null);
  };
  return { stepId, tierId, tiers, choose, open: setStepId, close: () => setStepId(null) };
}

export type StepPicker = ReturnType<typeof createStepPicker>;
