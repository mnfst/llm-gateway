import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@solidjs/testing-library';
import type { ModelParams } from 'manifest-shared';

interface Handed {
  agentName: string;
  provider: string;
  authType: string;
  model: string;
  slotLabel: string;
  scope: string;
  getParams: (...args: unknown[]) => ModelParams | null;
  setParams: (...args: unknown[]) => Promise<void>;
}

// The parameters control is tested on its own. This stand-in shows what a
// route hands it and reads and writes parameters the way the dialog does.
vi.mock('../../../src/components/ModelParamsAffordance.jsx', () => ({
  default: (props: Handed) => (
    <button
      type="button"
      data-key={props.agentName}
      data-scope={props.scope}
      data-saved={JSON.stringify(
        props.getParams(props.scope, props.provider, props.authType, props.model),
      )}
      onClick={() =>
        void props.setParams(props.scope, props.provider, props.authType, props.model, {
          temperature: 0,
        })
      }
    >
      Parameters of {props.slotLabel}
    </button>
  ),
}));

import { RouteFallbacks, RouteModel } from '../../../src/components/workflow/WorkflowRouteModels';
import { catalogOf, customRoute, modelRoute } from '../../services/workflow-route.fixtures';

const saved = { temperature: 0.2 };
const params = { get: vi.fn(() => saved), set: vi.fn(() => Promise.resolve()) };
const route = customRoute('t1', {
  primary: modelRoute('gpt-x'),
  fallbacks: [modelRoute('gpt-y')],
});

function mount() {
  const shared = {
    agentName: 'my-key',
    route,
    catalog: catalogOf([route], []),
    params,
    busy: false,
    onPickModel: vi.fn(),
    onAddFallback: vi.fn(),
    onFallbacks: vi.fn(() => Promise.resolve()),
  };
  render(() => (
    <>
      <RouteModel {...shared} />
      <RouteFallbacks {...shared} />
    </>
  ));
}
const control = (model: string) =>
  screen.getByRole('button', { name: `Parameters of ${route.name} · ${model}` });

beforeEach(() => vi.clearAllMocks());

describe('the saved parameters of a route', () => {
  it('reads and writes the parameters of the model under the scope of its route', () => {
    mount();
    const primary = control(route.primary!.model);
    expect(primary.dataset.key).toBe('my-key');
    expect(primary.dataset.scope).toBe(route.paramsScope);
    expect(primary.dataset.saved).toBe(JSON.stringify(saved));
    const { provider, authType, model } = route.primary!;
    expect(params.get).toHaveBeenCalledWith(route.paramsScope, provider, authType, model);

    fireEvent.click(primary);
    expect(params.set).toHaveBeenCalledWith(route.paramsScope, provider, authType, model, {
      temperature: 0,
    });
  });

  it('keeps the parameters of a fallback apart from those of the model before it', () => {
    mount();
    const fallback = control('gpt-y');
    expect(fallback.dataset.key).toBe('my-key');
    fireEvent.click(fallback);
    expect(params.set).toHaveBeenCalledWith(
      route.paramsScope,
      route.fallbacks[0]!.provider,
      route.fallbacks[0]!.authType,
      'gpt-y',
      { temperature: 0 },
    );
  });
});
