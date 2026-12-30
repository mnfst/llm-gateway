import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@solidjs/testing-library';
import { createDecisionWorkflow, type WorkflowTraceStep } from 'manifest-shared';
import WorkflowItem from '../../../src/components/workflow/WorkflowItem';
import { END_ID, type LayoutItem } from '../../../src/services/workflow-layout';
import type { RouteCatalog } from '../../../src/services/workflow-route-view';
import {
  catalogOf,
  defaultRoute,
  modelRoute,
  twoRoutes,
} from '../../services/workflow-route.fixtures';

const onSelect = vi.fn();
const onOpenAdd = vi.fn();
const onCanvas = vi.fn();
const onChangeModel = vi.fn();
const definition = createDecisionWorkflow();
const place = (over: Partial<LayoutItem>): LayoutItem => ({
  id: 'risk',
  kind: 'node',
  x: 1,
  y: 2,
  width: 252,
  height: 72,
  ...over,
});
const unsure: WorkflowTraceStep = {
  nodeId: 'risk',
  type: 'decision',
  label: '',
  phase: 'request',
  output: 'unsure',
  durationMs: 1,
  detail: { verdict: 'unsure', probability: 0.5 },
};
const stop: WorkflowTraceStep = {
  ...unsure,
  nodeId: 'review',
  type: 'block',
  output: null,
  detail: {},
};
const mount = (
  item: LayoutItem,
  lit: string[] = [],
  steps: WorkflowTraceStep[] = [],
  catalog: RouteCatalog = twoRoutes(),
) =>
  render(() => (
    <div data-testid="canvas" onClick={onCanvas}>
      <WorkflowItem
        item={item}
        definition={definition}
        selectedId="risk"
        issues={[
          {
            nodeId: 'risk',
            port: null,
            code: 'missing_decision',
            message: 'Risky request?: choose a decision model',
          },
        ]}
        warnings={[{ nodeId: 'model', code: 'mask_without_restore', message: 'Worth a look' }]}
        connections={[]}
        highlight={{ nodes: new Set(lit), edges: new Set() }}
        steps={steps}
        catalog={catalog}
        onSelect={onSelect}
        onChangeModel={onChangeModel}
        addLabel={(at) => `Add a step on the "${at.port}" branch`}
        onOpenAdd={onOpenAdd}
      />
    </div>
  ));

beforeEach(() => vi.clearAllMocks());

describe('WorkflowItem', () => {
  it('draws a step with its issues, selected', () => {
    mount(place({}));
    const card = screen.getByRole('button', { name: /^Decision step: Risky request\?/ });
    expect(card.getAttribute('aria-pressed')).toBe('true');
    expect(card.className).toContain('wf-node--issue');
    fireEvent.click(card);
    expect(onSelect).toHaveBeenCalledExactlyOnceWith('risk');
  });

  it('gives a step the run it took part in, so a review is not read as a refusal', () => {
    mount(place({ id: 'review' }), ['risk', 'review'], [unsure, stop]);
    const card = screen.getByRole('button', { name: /^Block step: Review/ });
    expect(card.className).toContain('wf-node--held');
    expect(card.className).not.toContain('wf-node--issue');
    expect(card.getAttribute('aria-pressed')).toBe('false');
    expect(card.querySelector('.wf-node__outcome')!.textContent).toBe('held for review');
  });

  it('draws a model by its route, with the button that changes its model', () => {
    const custom = modelRoute('custom:1/qwen', 'custom:1');
    mount(
      place({ id: 'model', height: 84 }),
      [],
      [],
      catalogOf([defaultRoute({ primary: custom })]),
    );
    const card = screen.getByRole('button', { name: /^Model step: Default, qwen, No fallback/ });
    expect(card.querySelector('.wf-node__summary')!.textContent).toBe('qwen');
    // What is worth a look on this step reaches its card.
    expect(card.querySelector('.wf-node__badge--note')!.getAttribute('title')).toBe('Worth a look');
    expect(card.querySelector('.wf-route-letter')!.textContent).toBe('C');
    // The card and its button share the place the layout gave the step.
    expect(card.parentElement!.style.height).toBe('84px');
    expect(card.getAttribute('style')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Change model' }));
    expect(onChangeModel).toHaveBeenCalledExactlyOnceWith('default');
    expect(onSelect).not.toHaveBeenCalled();
    expect(onCanvas).not.toHaveBeenCalled();
  });

  it('says that the answer of a model is sent in one piece when a step reads it', () => {
    const note = () => [...document.querySelectorAll('.wf-node__note-text')].at(-1)!.textContent;
    mount(place({ id: 'model' }));
    expect(note()).toBe('No fallback');
    expect(document.querySelector('.wf-node__stream')).toBeNull();
    const model = definition.nodes.find((node) => node.id === 'model')!;
    model.outputs.next = 'review';
    mount(place({ id: 'model' }));
    expect(note()).toBe('No fallback · sent in one piece once checked');
    model.outputs.next = null;
  });

  it('draws nothing for a step the workflow no longer has', () => {
    mount(place({ id: 'gone' }));
    expect(screen.getByTestId('canvas').textContent).toBe('');
  });

  it('opens the menu of an open branch, without reaching the canvas', () => {
    const item = place({
      id: 'add:risk:unsure',
      kind: 'add',
      parent: { nodeId: 'risk', port: 'unsure' },
    });
    mount(item);
    const add = screen.getByRole('button', { name: 'Add a step on the "unsure" branch' });
    expect(add.textContent).toBe('Add step');
    expect(add.getAttribute('aria-haspopup')).toBe('menu');
    expect(add.getAttribute('data-branch')).toBe('risk:unsure');
    expect(add.style.left).toBe('1px');
    expect(add.style.height).toBe('72px');
    fireEvent.click(add);
    expect(onOpenAdd).toHaveBeenCalledExactlyOnceWith({ nodeId: 'risk', port: 'unsure' }, item);
    expect(onCanvas).not.toHaveBeenCalled();
  });

  it('draws the response, lit when the run reached it', () => {
    const end = place({ id: END_ID, kind: 'end' });
    mount(end);
    expect(screen.getByText('Response').className).toBe('wf-end');
    mount(end, [END_ID]);
    expect(screen.getAllByText('Response')[1]!.className).toContain('wf-end--traced');
  });
});
