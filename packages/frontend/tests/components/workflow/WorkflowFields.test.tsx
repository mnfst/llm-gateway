import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@solidjs/testing-library';
import { createSignal } from 'solid-js';
import {
  Field,
  ModelButton,
  RadioList,
  Segmented,
  radioKeyDown,
  radioTabIndex,
} from '../../../src/components/workflow/WorkflowFields';

const OPTIONS = [
  { value: 'a', label: 'First' },
  { value: 'b', label: 'Second' },
  { value: 'c', label: 'Third' },
];
const onChange = vi.fn();
const radio = (name: string) => screen.getByRole('radio', { name });
const tabStops = () => screen.getAllByRole('radio').map((el) => el.tabIndex);

beforeEach(() => vi.clearAllMocks());

describe('Field', () => {
  it('labels its control, with a help line only when there is one', () => {
    render(() => (
      <>
        <Field label="Name" for="name" hint="Shown on the canvas.">
          <input id="name" />
        </Field>
        <Field label="Bare">
          <span />
        </Field>
      </>
    ));
    expect(screen.getByLabelText('Name').id).toBe('name');
    expect(screen.getByText('Shown on the canvas.').className).toBe('wf-field__hint');
    expect(document.querySelectorAll('.wf-field__hint')).toHaveLength(1);
  });
});

describe('radioTabIndex', () => {
  it('gives the Tab key to the chosen option, or to the first one while none is chosen', () => {
    expect(radioTabIndex(true, 2, true)).toBe(0);
    expect(radioTabIndex(false, 0, true)).toBe(-1);
    expect(radioTabIndex(false, 0, false)).toBe(0);
    expect(radioTabIndex(false, 1, false)).toBe(-1);
  });
});

describe('Segmented', () => {
  const mount = (start = 'a') => {
    const [value, setValue] = createSignal(start);
    onChange.mockImplementation(setValue);
    render(() => <Segmented label="Pick" value={value()} options={OPTIONS} onChange={onChange} />);
  };

  it('is a group of radio buttons with one Tab stop', () => {
    mount('b');
    expect(screen.getByRole('radiogroup', { name: 'Pick' })).toBeDefined();
    expect(radio('Second').getAttribute('aria-checked')).toBe('true');
    expect(radio('Second').className).toContain('wf-segmented__option--active');
    expect(tabStops()).toEqual([-1, 0, -1]);
    fireEvent.click(radio('Third'));
    expect(onChange).toHaveBeenCalledExactlyOnceWith('c');
    expect(tabStops()).toEqual([-1, -1, 0]);
  });

  it('gives the first option the Tab key when the value is none of them', () => {
    mount('other');
    expect(tabStops()).toEqual([0, -1, -1]);
  });

  it('moves with the arrow keys, round the ends, and to the ends with Home and End', () => {
    mount('a');
    fireEvent.keyDown(radio('First'), { key: 'ArrowRight' });
    expect(onChange).toHaveBeenLastCalledWith('b');
    expect(document.activeElement).toBe(radio('Second'));
    fireEvent.keyDown(radio('Second'), { key: 'ArrowDown' });
    expect(onChange).toHaveBeenLastCalledWith('c');
    fireEvent.keyDown(radio('Third'), { key: 'ArrowRight' });
    expect(onChange).toHaveBeenLastCalledWith('a');
    fireEvent.keyDown(radio('First'), { key: 'ArrowLeft' });
    expect(onChange).toHaveBeenLastCalledWith('c');
    fireEvent.keyDown(radio('Third'), { key: 'ArrowUp' });
    expect(onChange).toHaveBeenLastCalledWith('b');
    fireEvent.keyDown(radio('Second'), { key: 'End' });
    expect(onChange).toHaveBeenLastCalledWith('c');
    fireEvent.keyDown(radio('Third'), { key: 'Home' });
    expect(onChange).toHaveBeenLastCalledWith('a');
    expect(document.activeElement).toBe(radio('First'));
  });

  it('leaves every other key alone', () => {
    mount('a');
    const event = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true });
    radio('First').dispatchEvent(event);
    expect(event.defaultPrevented).toBe(false);
    expect(onChange).not.toHaveBeenCalled();
  });
});

describe('radioKeyDown', () => {
  it('does nothing for a radio button that is in no group', () => {
    render(() => (
      <button type="button" role="radio" aria-checked="false" onKeyDown={radioKeyDown}>
        Alone
      </button>
    ));
    const event = new KeyboardEvent('keydown', {
      key: 'ArrowRight',
      bubbles: true,
      cancelable: true,
    });
    radio('Alone').dispatchEvent(event);
    expect(event.defaultPrevented).toBe(false);
  });
});

describe('RadioList', () => {
  it('lists one option per line, as a group of radio buttons', () => {
    render(() => <RadioList label="Reads" value="b" options={OPTIONS} onChange={onChange} />);
    expect(screen.getByRole('radiogroup', { name: 'Reads' })).toBeDefined();
    expect(radio('Second').className).toContain('wf-guardrail--on');
    expect(radio('First').className).toContain('wf-guardrail--plain');
    expect(tabStops()).toEqual([-1, 0, -1]);
    fireEvent.click(radio('First'));
    expect(onChange).toHaveBeenLastCalledWith('a');
    fireEvent.keyDown(radio('Second'), { key: 'ArrowDown' });
    expect(onChange).toHaveBeenLastCalledWith('c');
  });

  it('gives the first option the Tab key when none is chosen', () => {
    render(() => <RadioList label="Reads" value="" options={OPTIONS} onChange={onChange} />);
    expect(tabStops()).toEqual([0, -1, -1]);
  });
});

describe('ModelButton', () => {
  const onClick = vi.fn();
  const mount = (route: Parameters<typeof ModelButton>[0]['route']) =>
    render(() => <ModelButton route={route} models={[]} customProviders={[]} onClick={onClick} />);

  it('asks to choose a model while the step has none', () => {
    mount(null);
    const button = screen.getByRole('button');
    expect(button.className).toContain('wf-model-button--empty');
    expect(button.textContent).toContain('Choose');
    expect(document.querySelector('.wf-model-button__meta')).toBeNull();
    fireEvent.click(button);
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it('names the model of the step and how it is paid for', () => {
    mount({ provider: 'anthropic', authType: 'subscription', model: 'claude-x' });
    const button = screen.getByRole('button');
    expect(button.className).not.toContain('wf-model-button--empty');
    expect(button.textContent).toContain('claude-x');
    expect(button.textContent).toContain('Change');
    expect(document.querySelector('.wf-model-button__meta')!.textContent).toBe('Subscription');
  });
});
