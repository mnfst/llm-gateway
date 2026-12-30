import { Index, Show, createSignal, type Component } from 'solid-js';
import {
  WORKFLOW_CONDITION_MAX_RULES,
  type WorkflowConditionNode,
  type WorkflowConditionRule,
} from 'manifest-shared';
import {
  OTHERWISE_LABEL,
  addRule,
  canAddRule,
  conditionRuleName,
  moveRule,
  removeRule,
  updateRule,
} from '../../services/workflow-branches.js';
import WorkflowConditionRuleRow from './WorkflowConditionRule.js';
import { IconPlus } from './icons.js';

interface Props {
  node: WorkflowConditionNode;
  /** `said` names a change the canvas offers to take back. */
  onChange: (patch: Partial<WorkflowConditionNode>, said?: string) => void;
}

/** Gives the focus back to the branch that moved: its buttons changed place with it. */
function focusMoved(list: HTMLElement | undefined, ruleId: string, delta: -1 | 1): void {
  const row = list?.querySelector(`[data-rule="${ruleId}"]`);
  const button = (way: number) =>
    row?.querySelector<HTMLButtonElement>(`[data-move="${way}"]:not([disabled])`);
  (button(delta) ?? button(-delta))?.focus();
}

/** Adds a branch, until the step has as many as it can hold. */
const AddBranch: Component<{ node: WorkflowConditionNode; onAdd: () => void }> = (props) => (
  <Show
    when={canAddRule(props.node)}
    fallback={
      <p class="wf-field__hint">An If step has at most {WORKFLOW_CONDITION_MAX_RULES} branches.</p>
    }
  >
    <button type="button" class="wf-text-button" onClick={() => props.onAdd()}>
      <IconPlus size={13} />
      Add a branch
    </button>
  </Show>
);

/**
 * Settings of an If step: its branches in the order they are checked, then
 * "Otherwise". One branch is open at a time, so that a long list stays short.
 */
const WorkflowConditionForm: Component<Props> = (props) => {
  let list: HTMLUListElement | undefined;
  const only = props.node.rules.length === 1 ? props.node.rules[0]!.id : null;
  const [openId, setOpenId] = createSignal<string | null>(only);
  const add = () => {
    const patch = addRule(props.node);
    props.onChange(patch);
    setOpenId(patch.rules[patch.rules.length - 1]!.id);
  };
  const move = (ruleId: string, delta: -1 | 1) => {
    props.onChange(moveRule(props.node, ruleId, delta));
    focusMoved(list, ruleId, delta);
  };
  const remove = (rule: WorkflowConditionRule) =>
    props.onChange(
      removeRule(props.node, rule.id),
      `The "${conditionRuleName(rule)}" branch was removed.`,
    );
  return (
    <div class="wf-field">
      <span class="wf-field__label" id="wf-branches-label">
        Branches
      </span>
      <p class="wf-field__hint">
        The first branch that matches wins. A request that matches none takes "{OTHERWISE_LABEL}".
      </p>
      <ul ref={list} class="wf-branches" aria-labelledby="wf-branches-label">
        <Index each={props.node.rules}>
          {(rule, index) => (
            <WorkflowConditionRuleRow
              rule={rule()}
              index={index}
              count={props.node.rules.length}
              open={openId() === rule().id}
              onToggle={() => setOpenId(openId() === rule().id ? null : rule().id)}
              onChange={(patch) => props.onChange(updateRule(props.node, rule().id, patch))}
              onMove={(delta) => move(rule().id, delta)}
              onRemove={() => remove(rule())}
            />
          )}
        </Index>
        <li class="wf-branch wf-branch--otherwise">
          <span class="wf-branch__name">{OTHERWISE_LABEL}</span>
          <span class="wf-branch__note">When no branch matches</span>
        </li>
      </ul>
      <AddBranch node={props.node} onAdd={add} />
    </div>
  );
};

export default WorkflowConditionForm;
