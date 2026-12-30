import { createSignal } from 'solid-js';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@solidjs/testing-library';
import { TIER_COLORS } from 'manifest-shared';
import WorkflowRouteSettings, {
  ROUTE_NAME_MAX,
  routeNameProblem,
} from '../../../src/components/workflow/WorkflowRouteSettings';
import type { KeyRoute } from '../../../src/services/workflow-route-view';
import { customRoute, defaultRoute } from '../../services/workflow-route.fixtures';

const onRename = vi.fn();
const onColor = vi.fn();
const onDelete = vi.fn();
const premium = () => customRoute('tier-1', { name: 'Premium' });
const batch = () => customRoute('tier-2', { name: 'Batch' });
interface Options {
  inUse?: boolean;
  busy?: boolean;
}
function mount(start: KeyRoute = premium(), options: Options = {}) {
  const [route, setRoute] = createSignal(start);
  render(() => (
    <WorkflowRouteSettings
      route={route()}
      routes={[defaultRoute(), premium(), batch()]}
      inUse={options.inUse ?? false}
      busy={options.busy ?? false}
      onRename={onRename}
      onColor={onColor}
      onDelete={onDelete}
    />
  ));
  return { setRoute };
}
const name = () => screen.getByLabelText('Route name') as HTMLInputElement;
const remove = () => screen.getByRole('button', { name: 'Delete route' }) as HTMLButtonElement;

beforeEach(() => vi.clearAllMocks());

describe('routeNameProblem', () => {
  const routes = [defaultRoute(), premium(), batch()];

  it('asks for a name', () => {
    expect(routeNameProblem('   ', premium(), routes)).toBe('Give the route a name.');
  });

  it('refuses the name of another custom route, whatever its case', () => {
    expect(routeNameProblem(' batch ', premium(), routes)).toBe('Another route has this name.');
  });

  it('takes its own name, a new one, and the name of the default route', () => {
    expect(routeNameProblem('PREMIUM', premium(), routes)).toBeNull();
    expect(routeNameProblem('Legal', premium(), routes)).toBeNull();
    expect(routeNameProblem('Default', premium(), routes)).toBeNull();
  });
});

describe('WorkflowRouteSettings: the name', () => {
  it('renames the route when the field is left', () => {
    mount();
    expect(name().value).toBe('Premium');
    expect(name().maxLength).toBe(ROUTE_NAME_MAX);
    fireEvent.input(name(), { target: { value: '  Legal  ' } });
    expect(onRename).not.toHaveBeenCalled();
    fireEvent.blur(name());
    expect(onRename).toHaveBeenCalledExactlyOnceWith('Legal');
  });

  it('renames the route on Enter, and on no other key', () => {
    mount();
    name().focus();
    fireEvent.input(name(), { target: { value: 'Legal' } });
    fireEvent.keyDown(name(), { key: 'a' });
    expect(document.activeElement).toBe(name());
    fireEvent.keyDown(name(), { key: 'Enter' });
    expect(document.activeElement).not.toBe(name());
  });

  it('writes nothing when the name did not change', () => {
    mount();
    fireEvent.input(name(), { target: { value: 'Premium ' } });
    fireEvent.blur(name());
    expect(onRename).not.toHaveBeenCalled();
  });

  it('says why a name cannot be taken, and puts the name back when the field is left', () => {
    mount();
    fireEvent.input(name(), { target: { value: 'batch' } });
    expect(screen.getByRole('alert').textContent).toBe('Another route has this name.');
    expect(name().getAttribute('aria-invalid')).toBe('true');
    expect(name().getAttribute('aria-describedby')).toBe(screen.getByRole('alert').id);
    fireEvent.input(name(), { target: { value: '' } });
    expect(screen.getByRole('alert').textContent).toBe('Give the route a name.');
    fireEvent.blur(name());
    expect(name().value).toBe('Premium');
    expect(screen.queryByRole('alert')).toBeNull();
    expect(name().getAttribute('aria-describedby')).toBeNull();
    expect(onRename).not.toHaveBeenCalled();
  });

  it('shows another route, and the name the server kept', () => {
    const { setRoute } = mount();
    fireEvent.input(name(), { target: { value: 'Half typed' } });
    setRoute(batch());
    expect(name().value).toBe('Batch');
    setRoute({ ...batch(), name: 'Batch jobs' });
    expect(name().value).toBe('Batch jobs');
  });
});

describe('WorkflowRouteSettings: the colour', () => {
  const swatch = (color: string) => screen.getByRole('radio', { name: color });

  it('offers every colour of a custom tier, the one of the route chosen', () => {
    mount();
    const group = screen.getByRole('radiogroup', { name: 'Colour' });
    expect(group.querySelectorAll('[role="radio"]')).toHaveLength(TIER_COLORS.length);
    expect(swatch('indigo').getAttribute('aria-checked')).toBe('true');
    expect(swatch('indigo').tabIndex).toBe(0);
    expect(swatch('indigo').className).toContain('header-tier-modal__swatch--active');
  });

  it('gives the route another colour, with a click or the arrow keys', () => {
    mount();
    const other = TIER_COLORS.find((color) => color !== 'indigo')!;
    fireEvent.click(swatch(other));
    expect(onColor).toHaveBeenCalledExactlyOnceWith(other);
    // The colour it has already writes nothing.
    fireEvent.click(swatch('indigo'));
    expect(onColor).toHaveBeenCalledTimes(1);
    fireEvent.keyDown(swatch('indigo'), { key: 'ArrowRight' });
    expect(onColor).toHaveBeenCalledTimes(2);
  });
});

describe('WorkflowRouteSettings: deleting', () => {
  it('asks first, and deletes once told to', () => {
    mount();
    fireEvent.click(remove());
    const dialog = screen.getByRole('alertdialog', { name: 'Delete the route "Premium"?' });
    expect(dialog.textContent).toContain('This step goes back to the default route.');
    expect(onDelete).not.toHaveBeenCalled();
    fireEvent.click(screen.getAllByRole('button', { name: 'Delete route' }).at(-1)!);
    expect(onDelete).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('alertdialog')).toBeNull();
  });

  it('keeps the route when the question is turned down', () => {
    mount();
    fireEvent.click(remove());
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(onDelete).not.toHaveBeenCalled();
  });

  it('cannot delete a route a step still sends requests to, and says what to do', () => {
    mount(premium(), { inUse: true });
    expect(remove().disabled).toBe(true);
    const why = document.getElementById(remove().getAttribute('aria-describedby')!)!;
    expect(why.textContent).toContain('Give that step another route and save');
  });

  it('takes no change while the route is being written', () => {
    mount(premium(), { busy: true });
    expect(remove().disabled).toBe(true);
    expect(remove().getAttribute('aria-describedby')).toBeNull();
    expect(name().disabled).toBe(true);
    expect((screen.getByRole('radio', { name: 'indigo' }) as HTMLButtonElement).disabled).toBe(
      true,
    );
  });
});
