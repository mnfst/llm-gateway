import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@solidjs/testing-library';
import {
  createDefaultWorkflow,
  createTierWorkflow,
  type WorkflowDefinition,
} from 'manifest-shared';
import WorkflowCanvas from '../../../src/components/workflow/WorkflowCanvas';
import { layoutWorkflow } from '../../../src/services/workflow-layout';
import { catalogOf, customRoute, defaultRoute } from '../../services/workflow-route.fixtures';

const actions = {
  onSelect: vi.fn(),
  onAdd: vi.fn(),
  onConnect: vi.fn(),
  onDisconnect: vi.fn(),
  onChangeModel: vi.fn(),
};
const catalog = catalogOf([
  defaultRoute(),
  customRoute('tier-1', { name: 'Premium model' }),
  customRoute('tier-2'),
]);
const mount = (definition: WorkflowDefinition) =>
  render(() => (
    <WorkflowCanvas
      definition={definition}
      layout={layoutWorkflow(definition)}
      selectedId={null}
      issues={[]}
      warnings={[]}
      connections={[]}
      highlight={{ nodes: new Set(), edges: new Set() }}
      steps={[]}
      catalog={catalog}
      panelWidth={0}
      insetBottom={64}
      {...actions}
    />
  ));

beforeEach(() => vi.clearAllMocks());

describe('WorkflowCanvas: the models of the routes', () => {
  /** What an outside check presses to change the model of a key. */
  const MODEL_BUTTON = /(add|select|choose|change|pick).*model/i;
  const tiers = [
    { id: 'tier-1', name: 'Premium model', header_key: 'x-manifest-tier', header_value: 'premium' },
    { id: 'tier-2', name: 'Batch', header_key: 'x-manifest-tier', header_value: 'batch' },
  ];
  it('opens the model picker of a route from its step', () => {
    mount(createDefaultWorkflow());
    fireEvent.click(screen.getByRole('button', { name: 'Change model' }));
    expect(actions.onChangeModel).toHaveBeenCalledExactlyOnceWith('default');
    expect(actions.onSelect).not.toHaveBeenCalled();
  });

  it('writes the model button of the default route before every other one', () => {
    // The custom routes are laid out above the default one, and have no model yet.
    const definition = createTierWorkflow(tiers);
    mount(definition);
    const buttons = screen.getAllByRole('button', { name: MODEL_BUTTON });
    expect(buttons[0]!.getAttribute('aria-label')).toBe('Change model');
    expect(buttons[0]!.previousElementSibling!.getAttribute('aria-label')).toMatch(
      /^Model step: Default, GPT X/,
    );
    expect(buttons.slice(1, 3).map((button) => button.textContent)).toEqual([
      'Choose a model',
      'Choose a model',
    ]);
    fireEvent.click(buttons[1]!);
    expect(actions.onChangeModel).toHaveBeenCalledExactlyOnceWith('tier-1');
  });

  it('writes the open branches after the steps, whatever they are called', () => {
    const definition = createTierWorkflow(tiers);
    const gate = definition.nodes.find((node) => node.type === 'condition')!;
    const [first] = Object.keys(gate.outputs);
    gate.outputs[first!] = null;
    mount(definition);
    // The open branch is called "Premium model": its "Add step" would be taken for a model button.
    const open = screen.getByRole('button', { name: /^Add a step on the "Premium model" branch/ });
    const buttons = screen.getAllByRole('button', { name: MODEL_BUTTON });
    expect(buttons[0]!.getAttribute('aria-label')).toBe('Change model');
    expect(buttons.indexOf(open)).toBeGreaterThan(0);
    const steps = [...document.querySelectorAll('[data-node-id]')];
    expect(steps.every((step) => step.compareDocumentPosition(open) & 4)).toBe(true);
  });
});
