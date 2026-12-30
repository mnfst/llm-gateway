import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@solidjs/testing-library';
import {
  createBlockNode,
  createConditionNode,
  createDecisionNode,
  createDefaultWorkflow,
  createGuardNode,
  createInferenceNode,
  createRestoreNode,
  type WorkflowNode,
  type WorkflowTraceStep,
} from 'manifest-shared';
import WorkflowNodeCard from '../../../src/components/workflow/WorkflowNodeCard';
import type { LayoutItem } from '../../../src/services/workflow-layout';
import { nodeHeight } from '../../../src/services/workflow-metrics';

const onSelect = vi.fn();
/** The canvas behind the card: a press on it clears the selection. */
const onCanvas = vi.fn();
interface Options {
  selected?: boolean;
  issues?: number;
  gone?: boolean;
  warning?: string;
  traced?: boolean;
  step?: WorkflowTraceStep;
  steps?: WorkflowTraceStep[];
}
function mount(node: WorkflowNode, options: Options = {}) {
  const item: LayoutItem = {
    id: node.id,
    kind: 'node',
    x: 10,
    y: 20,
    width: 252,
    height: nodeHeight(node),
  };
  render(() => (
    <div onClick={onCanvas}>
      <WorkflowNodeCard
        node={node}
        item={item}
        selected={options.selected ?? false}
        issues={options.issues ?? 0}
        gone={options.gone}
        warning={options.warning}
        traced={options.traced ?? false}
        step={options.step}
        steps={options.steps}
        models={[]}
        customProviders={[]}
        onSelect={onSelect}
      />
    </div>
  ));
  return screen.getByRole('button');
}
const step = (over: Partial<WorkflowTraceStep>): WorkflowTraceStep => ({
  nodeId: 'd',
  type: 'decision',
  label: '',
  phase: 'request',
  output: 'yes',
  durationMs: 1,
  detail: {},
  ...over,
});
const tops = (card: HTMLElement) =>
  [...card.querySelectorAll<HTMLElement>('.wf-node__handle--out')].map((el) => el.style.top);
const decision = {
  ...createDecisionNode('d'),
  label: 'Risky request?',
  instructions: 'Is this request risky?',
  decision: {
    id: 'c',
    provider: 'vercel_ai_gateway' as const,
    model: 'typesafe-ai/jev',
    timeoutMs: 5000,
  },
};

beforeEach(() => vi.clearAllMocks());

describe('WorkflowNodeCard: a Decision step', () => {
  it('shows its name, who answers and the question, with one handle per answer', () => {
    const card = mount(decision);
    expect(card.getAttribute('aria-label')).toBe(
      'Decision step: Risky request?, Jev · Is this request risky?',
    );
    expect(card.getAttribute('tabindex')).toBe('0');
    expect(card.className).toContain('wf-node--decision');
    expect(card.querySelector('.wf-node__summary')!.textContent).toBe(
      'Jev · Is this request risky?',
    );
    expect(card.querySelector('.wf-node__tile svg')).not.toBeNull();
    expect(card.querySelector('.wf-node__handle--in')).not.toBeNull();
    expect(tops(card)).toEqual(['18px', '36px', '54px']);
    expect(card.style.height).toBe('72px');
    expect(card.style.left).toBe('10px');
    expect(card.style.top).toBe('20px');
    expect(card.style.width).toBe('252px');
  });

  it('grows with the options of a choice', () => {
    const choices = ['a', 'b', 'c', 'd', 'e'].map((value) => ({ value, description: '' }));
    const card = mount({ ...decision, kind: 'choice', choices });
    expect(tops(card)).toHaveLength(6);
    expect(card.style.height).toBe('126px');
  });

  it('has one way on after the model', () => {
    const card = mount(createDecisionNode('d', 'response'));
    expect(tops(card)).toEqual(['36px']);
    expect(card.getAttribute('aria-label')).toBe(
      'Decision step: Decision, Choose a decision model',
    );
    expect(card.querySelector('.wf-node__summary')!.textContent).toBe('Choose a decision model');
  });

  it('says what it answered in the run being shown', () => {
    const asked = step({ output: 'yes', detail: { verdict: 'yes', probability: 0.97 } });
    const card = mount(decision, { traced: true, step: asked, steps: [asked] });
    expect(card.querySelector('.wf-node__outcome')!.textContent).toBe('Yes · 97%');
    expect(card.querySelector('.wf-node__badge--ok')!.className).not.toMatch(/warn|blocked/);
    expect(card.className).toContain('wf-node--traced');
    expect(card.className).not.toContain('wf-node--held');
  });

  it('is marked when it holds the answer for review, and when it blocks it', () => {
    const held = step({ phase: 'response', output: null, detail: { review: true } });
    const card = mount(createDecisionNode('d', 'response'), { traced: true, step: held });
    expect(card.className).toContain('wf-node--held');
    expect(card.querySelector('.wf-node__badge')!.className).toContain('wf-node__badge--warn');
    expect(card.querySelector('.wf-node__outcome')!.className).toContain('wf-node__outcome--warn');
    expect(card.querySelector('.wf-node__outcome')!.textContent).toBe('Held for review');
  });
});

describe('WorkflowNodeCard: the other steps', () => {
  it('tells a Block step that holds a request for review from one that refuses it', () => {
    const unsure = step({ output: 'unsure', detail: { verdict: 'unsure' } });
    const stop = step({ nodeId: 'b', type: 'block', output: null });
    const held = mount(createBlockNode('b'), { traced: true, step: stop, steps: [unsure, stop] });
    expect(held.className).toContain('wf-node--held');
    expect(held.querySelector('.wf-node__outcome')!.textContent).toBe('held for review');
    expect(held.querySelector('.wf-node__badge')!.className).not.toContain('--blocked');
  });

  it('marks a refusal as one', () => {
    const stop = step({ nodeId: 'b', type: 'block', output: null });
    const card = mount(createBlockNode('b'), { traced: true, step: stop, steps: [stop] });
    expect(card.className).not.toContain('wf-node--held');
    expect(card.querySelector('.wf-node__badge')!.className).toContain('wf-node__badge--blocked');
    expect(card.querySelector('.wf-node__outcome')!.textContent).toBe('blocked');
  });

  it('flags a step that needs attention, until a run is shown', () => {
    const card = mount(createConditionNode('c'), { issues: 2 });
    expect(card.className).toContain('wf-node--issue');
    expect(card.querySelector('.wf-node__badge--issue')!.getAttribute('title')).toBe(
      'Needs attention',
    );
    expect(tops(card)).toEqual(['22px', '50px']);
    expect(card.querySelector('.wf-node__outcome')).toBeNull();
  });

  it.each<[string, WorkflowNode, string]>([
    ['If', createConditionNode('c'), 'Not set up yet'],
    ['Guardrail', createGuardNode('g'), 'Choose a guardrail'],
    [
      'Guardrail',
      {
        ...createGuardNode('g'),
        guardrail: { id: 'c', provider: 'presidio', timeoutMs: 8000, onError: 'block' },
      },
      'Presidio · masks what it finds',
    ],
    ['Restore data', createRestoreNode('r'), 'Masked values go back in'],
  ])('draws a %s step with its icon and what it does', (kind, node, summary) => {
    const card = mount(node);
    expect(card.getAttribute('aria-label')).toMatch(new RegExp(`^${kind} step: `));
    expect(card.querySelector('.wf-node__tile svg')).not.toBeNull();
    expect(card.querySelector('.wf-node__summary')!.textContent).toBe(summary);
  });

  it('has no way in for the request, and draws a model in its own way', () => {
    const start = mount(createDefaultWorkflow().nodes[0]!);
    expect(start.querySelector('.wf-node__handle--in')).toBeNull();
    expect(start.getAttribute('aria-label')).toBe('Request step: Request, Every request');
  });

  it("draws the key's routing, a named model and the private model", () => {
    const routing = mount(createInferenceNode('m', null), { selected: true });
    expect(routing.getAttribute('aria-pressed')).toBe('true');
    expect(routing.className).toContain('wf-node--selected');
    expect(routing.className).not.toContain('wf-node--private');
    expect(routing.querySelector('.wf-node__summary')!.textContent).toBe("This key's routing");
  });

  it('draws a model of its own, in the private color when it answers private requests', () => {
    const route = { provider: 'openai', authType: 'api_key' as const, model: 'gpt-x' };
    const card = mount({ ...createInferenceNode('m', route), metadata: { private: 'true' } });
    expect(card.className).toContain('wf-node--private');
    expect(card.querySelector('.wf-node__summary')!.textContent).toBe('gpt-x');
    expect(card.querySelector('.wf-node__tile')!.children.length).toBeGreaterThan(0);
  });

  it('selects the step, and keeps the press from reaching the canvas', () => {
    fireEvent.click(mount(decision));
    expect(onSelect).toHaveBeenCalledExactlyOnceWith('d');
    expect(onCanvas).not.toHaveBeenCalled();
  });
});

describe('WorkflowNodeCard: what needs a look', () => {
  const guard = {
    ...createGuardNode('g'),
    label: 'Mask',
    guardrail: {
      id: 'c',
      provider: 'presidio' as const,
      timeoutMs: 8000,
      onError: 'block' as const,
    },
  };

  it('says a step lost its guardrail, on the card and to a screen reader', () => {
    const card = mount(guard, { gone: true, issues: 1 });
    const summary = card.querySelector('.wf-node__summary')!;
    expect(summary.textContent).toBe('No longer connected');
    expect(summary.className).toContain('wf-node__summary--gone');
    expect(card.getAttribute('aria-label')).toBe(
      'Guardrail step: Mask, No longer connected, needs attention',
    );
    expect(card.querySelector('.wf-node__badge--issue')).not.toBeNull();
    expect(card.querySelector('.wf-node__badge--note')).toBeNull();
  });

  it('marks a step that is worth a look without calling it unfinished', () => {
    const warning = 'Mask: the answer keeps the placeholders';
    const card = mount(guard, { warning });
    const badge = card.querySelector('.wf-node__badge--note')!;
    expect(badge.getAttribute('title')).toBe(warning);
    expect(card.querySelector('.wf-node__badge--issue')).toBeNull();
    expect(card.className).not.toContain('wf-node--issue');
    expect(card.getAttribute('aria-label')).toContain(warning);
  });

  it('shows the run, not the note, on a step a run went through', () => {
    const took = step({
      nodeId: 'g',
      type: 'guard',
      detail: { guardrail: 'presidio', flagged: false },
    });
    const card = mount(guard, { warning: 'A note', traced: true, step: took, steps: [took] });
    expect(card.querySelector('.wf-node__badge--note')).toBeNull();
    expect(card.getAttribute('aria-label')).toContain('in this run: nothing flagged');
  });
});
