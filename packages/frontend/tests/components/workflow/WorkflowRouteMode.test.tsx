import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@solidjs/testing-library';
import WorkflowRouteMode from '../../../src/components/workflow/WorkflowRouteMode';
import type { KeyRoute } from '../../../src/services/workflow-route-view';
import {
  available,
  catalogOf,
  defaultRoute,
  modelRoute,
} from '../../services/workflow-route.fixtures';

const onMode = vi.fn();
const onReplace = vi.fn();
const models = [
  available('gpt-x'),
  available('gpt-y'),
  available('old-one', 'openai', { capabilities: [] }),
];
interface Options {
  checked?: boolean;
  busy?: boolean;
}
const mount = (route: KeyRoute, options: Options = {}) =>
  render(() => (
    <WorkflowRouteMode
      route={route}
      catalog={catalogOf([route], models)}
      checked={options.checked ?? false}
      busy={options.busy ?? false}
      onMode={onMode}
      onReplace={onReplace}
    />
  ));
const radio = (name: string) => screen.getByRole('radio', { name }) as HTMLButtonElement;
const hints = () =>
  [...document.querySelectorAll('.wf-field__hint')].map((element) => element.textContent);

beforeEach(() => vi.clearAllMocks());

describe('WorkflowRouteMode', () => {
  it('answers as the caller asks until told to always stream', () => {
    mount(defaultRoute());
    expect(screen.getByRole('radiogroup', { name: 'Answers' })).toBeDefined();
    expect(radio('As the caller asks').getAttribute('aria-checked')).toBe('true');
    expect(hints()[0]).toContain('A request that asks for a stream gets one.');
    // Choosing what is chosen already writes nothing.
    fireEvent.click(radio('As the caller asks'));
    expect(onMode).not.toHaveBeenCalled();
    fireEvent.click(radio('Always stream'));
    expect(onMode).toHaveBeenCalledExactlyOnceWith('stream');
    expect(document.querySelector('.response-mode-modal__blocker')).toBeNull();
  });

  it('goes back to what the caller asks from a route that always streams', () => {
    mount(defaultRoute({ responseMode: 'stream' }));
    expect(radio('Always stream').getAttribute('aria-checked')).toBe('true');
    expect(hints()[0]).toContain('Only models that can stream are used.');
    fireEvent.click(radio('As the caller asks'));
    expect(onMode).toHaveBeenCalledExactlyOnceWith('buffered');
  });

  it('cannot always stream while the route has no model', () => {
    mount(defaultRoute({ primary: null }));
    expect(radio('Always stream').disabled).toBe(true);
    expect(document.querySelector('.response-mode-modal__blocker')).toBeNull();
  });

  it('names the model that cannot stream, and offers to change it', () => {
    mount(defaultRoute({ primary: modelRoute('old-one') }));
    expect(radio('Always stream').disabled).toBe(true);
    const blocker = document.querySelector('.response-mode-modal__blocker')!;
    expect(blocker.textContent).toContain('because this model does not support streaming');
    expect(blocker.textContent).toContain('Change it to enable stream mode.');
    fireEvent.click(screen.getByRole('button', { name: 'Change old-one' }));
    expect(onReplace).toHaveBeenCalledExactlyOnceWith('primary');
  });

  it('names every fallback that cannot stream, each with its place', () => {
    const fallbacks = [modelRoute('gpt-y'), modelRoute('old-one'), modelRoute('unknown')];
    mount(defaultRoute({ fallbacks }));
    const blocker = document.querySelector('.response-mode-modal__blocker')!;
    expect(blocker.textContent).toContain('because these models do not support streaming');
    expect(blocker.textContent).toContain('Change them to enable stream mode.');
    const places = [...blocker.querySelectorAll('.response-mode-modal__blocker-meta')];
    expect(places.map((element) => element.textContent)).toEqual(['Fallback 2', 'Fallback 3']);
    fireEvent.click(screen.getByRole('button', { name: 'Change unknown' }));
    expect(onReplace).toHaveBeenCalledExactlyOnceWith(2);
  });

  it('keeps a route that already streams on, whatever its models can do', () => {
    mount(defaultRoute({ primary: modelRoute('old-one'), responseMode: 'stream' }));
    expect(radio('Always stream').disabled).toBe(false);
    expect(document.querySelector('.response-mode-modal__blocker')).toBeNull();
  });

  it('says the answer leaves in one piece when a step checks it', () => {
    mount(defaultRoute(), { checked: true });
    expect(hints().at(-1)).toBe(
      'A step checks the answer of this model: whatever is chosen here, the answer is sent in one piece once checked.',
    );
  });

  it('takes no change while the route is being written', () => {
    mount(defaultRoute(), { busy: true });
    expect(radio('As the caller asks').disabled).toBe(true);
    expect(radio('Always stream').disabled).toBe(true);
  });
});
