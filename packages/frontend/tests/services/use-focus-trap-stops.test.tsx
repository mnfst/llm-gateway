import { describe, it, expect, beforeEach } from 'vitest';
import { render } from '@solidjs/testing-library';
import { createSignal, Show, type JSX } from 'solid-js';
import { useFocusTrap } from '../../src/services/use-focus-trap.js';

function Trap(props: {
  open?: boolean;
  fallback?: () => HTMLElement | null;
  children: JSX.Element;
}) {
  let ref: HTMLDivElement | undefined;
  useFocusTrap(
    () => props.open ?? true,
    () => ref,
    { fallbackFocus: props.fallback },
  );
  return (
    <div ref={ref} data-testid="trap">
      {props.children}
    </div>
  );
}

const byId = (id: string) => document.getElementById(id) as HTMLElement;
const tab = (shift = false) => {
  const event = new KeyboardEvent('keydown', {
    key: 'Tab',
    shiftKey: shift,
    bubbles: true,
    cancelable: true,
  });
  document.querySelector('[data-testid="trap"]')!.dispatchEvent(event);
  return event;
};
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('useFocusTrap: Tab stops', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
  });

  it('focuses the checked radio of a first group on open, not an unchecked one', async () => {
    render(() => (
      <Trap>
        <input type="radio" name="act" id="r1" />
        <input type="radio" name="act" id="r2" checked />
        <button id="b1">b1</button>
      </Trap>
    ));
    await flush();
    expect(document.activeElement?.id).toBe('r2');
    // Shift+Tab from that stop wraps to the last one instead of leaving.
    expect(tab(true).defaultPrevented).toBe(true);
    expect(document.activeElement?.id).toBe('b1');
  });

  it('treats a last group with nothing checked as one stop, whichever radio has focus', async () => {
    render(() => (
      <Trap>
        <button id="b1">b1</button>
        <input type="radio" name="act" id="r1" />
        <input type="radio" name="act" id="r2" />
      </Trap>
    ));
    await flush();
    // Tab from any radio of a last group with nothing checked wraps to the first stop.
    byId('r2').focus();
    expect(tab().defaultPrevented).toBe(true);
    expect(document.activeElement?.id).toBe('b1');
    // Shift+Tab from the first stop lands on the group's first radio.
    tab(true);
    expect(document.activeElement?.id).toBe('r1');
  });
});

describe('useFocusTrap: radio groups', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
  });

  it('keeps a radio without a name as a stop of its own', async () => {
    render(() => (
      <Trap>
        <button id="b1">b1</button>
        <input type="radio" id="lone" />
      </Trap>
    ));
    await flush();
    byId('lone').focus();
    expect(tab().defaultPrevented).toBe(true);
    expect(document.activeElement?.id).toBe('b1');
    tab(true);
    expect(document.activeElement?.id).toBe('lone');
  });

  it('does not merge radios of the same name from different forms', async () => {
    render(() => (
      <Trap>
        <form>
          <button id="b1">b1</button>
          <input type="radio" name="act" id="a1" checked />
        </form>
        <form>
          <input type="radio" name="act" id="z1" />
        </form>
      </Trap>
    ));
    await flush();
    // The second form's group has nothing checked, so z1 is the last stop.
    byId('z1').focus();
    expect(tab().defaultPrevented).toBe(true);
    expect(document.activeElement?.id).toBe('b1');
  });
});

describe('useFocusTrap: focus after the close', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
  });

  function mount(fallback?: () => HTMLElement | null) {
    const [open, setOpen] = createSignal(true);
    const [openerShown, setOpenerShown] = createSignal(true);
    render(() => (
      <>
        <main id="main">page</main>
        <Show when={openerShown()}>
          <button id="opener">open</button>
        </Show>
        <Show when={open()}>
          <Trap fallback={fallback}>
            <button id="b1">b1</button>
          </Trap>
        </Show>
      </>
    ));
    return { setOpen, setOpenerShown };
  }

  it('moves focus to the fallback when closing also removes the opener', async () => {
    const opened = mount(() => byId('main'));
    await flush();
    // The trap took focus before the opener was focused in this setup: focus
    // the opener and reopen so it is the element the trap remembers.
    opened.setOpen(false);
    byId('opener').focus();
    opened.setOpen(true);
    await flush();
    expect(document.activeElement?.id).toBe('b1');
    opened.setOpen(false);
    opened.setOpenerShown(false);
    await flush();
    expect(document.activeElement?.id).toBe('main');
    expect(byId('main').getAttribute('tabindex')).toBe('-1');
  });

  it('leaves focus on the opener when it is still there', async () => {
    const opened = mount(() => byId('main'));
    await flush();
    opened.setOpen(false);
    byId('opener').focus();
    opened.setOpen(true);
    await flush();
    opened.setOpen(false);
    await flush();
    expect(document.activeElement?.id).toBe('opener');
    expect(byId('main').hasAttribute('tabindex')).toBe(false);
  });

  it('keeps a tabindex the fallback already has, and accepts no fallback element', async () => {
    const opened = mount(() => document.querySelector<HTMLElement>('#missing'));
    await flush();
    opened.setOpen(false);
    opened.setOpenerShown(false);
    await flush();
    expect(document.activeElement).toBe(document.body);

    document.body.innerHTML = '';
    const again = mount(() => {
      const main = byId('main');
      main.setAttribute('tabindex', '0');
      return main;
    });
    await flush();
    again.setOpen(false);
    again.setOpenerShown(false);
    await flush();
    expect(document.activeElement?.id).toBe('main');
    expect(byId('main').getAttribute('tabindex')).toBe('0');
  });
});
