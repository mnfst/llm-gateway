import { fireEvent, render, screen, waitFor } from '@solidjs/testing-library';
import { createMemoryHistory, MemoryRouter, Route, Router } from '@solidjs/router';
import { createSignal, Show } from 'solid-js';
import { afterEach, describe, expect, it, vi } from 'vitest';
import SidePanel from '../../../src/components/ui/SidePanel';
import {
  panelHref,
  readPanel,
  takePanelDirection,
  usePanel,
  type Panel,
} from '../../../src/services/panel';
import { createUnsavedGuard } from '../../../src/services/unsaved-guard';

const save = vi.fn(async () => true);
let panel: Panel;
const [dirty, setDirty] = createSignal(false);
const [fixable, setFixable] = createSignal(false);

const Page = () => {
  panel = usePanel();
  const guard = createUnsavedGuard({
    dirty,
    save,
    discard: () => setDirty(false),
    canSave: () => !fixable(),
    keeps: (to) => to.includes('panel=key:'),
  });
  return (
    <>
      <button onClick={() => panel.show('model', 'a/b')}>row</button>
      <SidePanel
        open={panel.view() !== null}
        label="Model"
        title={<>Title {panel.view()?.id}</>}
        contentKey={panel.view()?.id}
        pageHref="/models/a/b"
        onBack={panel.canGoBack() ? panel.back : undefined}
        backLabel="Opus"
        onClose={panel.close}
        guard={guard}
        footer={<Show when={dirty()}>draft</Show>}
      >
        <button onClick={() => panel.push('key', 'hermes')}>Open hermes</button>
        <div role="dialog" aria-label="On top">
          <input aria-label="inside" />
        </div>
      </SidePanel>
    </>
  );
};

function open(address = '/models?q=x') {
  const history = createMemoryHistory();
  history.set({ value: address });
  render(() => (
    <MemoryRouter history={history}>
      <Route path="*" component={Page} />
    </MemoryRouter>
  ));
  return history;
}
const dialog = () => document.querySelector<HTMLElement>('.side-panel')!;
const isOpen = () => dialog().classList.contains('drawer--open');

afterEach(() => {
  setDirty(false);
  setFixable(false);
  save.mockClear();
});

describe('panel address', () => {
  it('reads and writes a view, and keeps the rest of the address', () => {
    expect(readPanel('?q=x')).toBeNull();
    expect(readPanel('?panel=add')).toEqual({ kind: 'add', id: '' });
    expect(readPanel('?panel=model:a/b:c')).toEqual({ kind: 'model', id: 'a/b:c' });
    expect(panelHref('/models', '?q=x', { kind: 'model', id: 'a/b' })).toBe(
      '/models?q=x&panel=model:a/b',
    );
    expect(panelHref('/models', '', { kind: 'add', id: '' })).toBe('/models?panel=add');
    expect(panelHref('/models', '?panel=add', null)).toBe('/models');
  });
});

describe('SidePanel', () => {
  describe('moving in the panel', () => {
    const animate = vi.fn(() => ({ finished: Promise.resolve(), cancel: vi.fn() }));
    const frames = () =>
      animate.mock.calls.map(([steps]: any) => steps[1].transform ?? steps[0].transform);
    const original = HTMLElement.prototype.animate;
    const media = window.matchMedia;
    afterEach(() => {
      HTMLElement.prototype.animate = original;
      animate.mockClear();
      window.matchMedia = media;
      vi.restoreAllMocks();
      takePanelDirection();
    });

    it('lets the content leave on one side and the next come from the other, both ways', async () => {
      HTMLElement.prototype.animate = animate as never;
      const history = open('/models?panel=model:a/b');
      fireEvent.click(await screen.findByText('Open hermes'));
      await waitFor(() => expect(history.get()).toBe('/models?panel=key:hermes'));
      await waitFor(() => expect(animate).toHaveBeenCalledTimes(2));
      expect(
        animate.mock.calls.map(([steps]: any) => steps.map((step: any) => step.transform)),
      ).toEqual([
        ['translateX(0)', 'translateX(-24px)'],
        ['translateX(24px)', 'translateX(0)'],
      ]);
      fireEvent.click(screen.getByText('← Opus'));
      await waitFor(() => expect(history.get()).toBe('/models?panel=model:a/b'));
      await waitFor(() => expect(animate).toHaveBeenCalledTimes(4));
      expect(frames().slice(2)).toEqual(['translateX(24px)', 'translateX(0)']);
    });

    it('shows the content again when the next view never comes', async () => {
      HTMLElement.prototype.animate = animate as never;
      open('/models?panel=model:a/b');
      await screen.findByText('Open hermes');
      // The same view again: nothing new arrives in the panel.
      panel.push('model', 'a/b');
      await waitFor(() => expect(animate).toHaveBeenCalledTimes(1));
      const left = animate.mock.results[0]!.value as { cancel: ReturnType<typeof vi.fn> };
      await waitFor(() => expect(left.cancel).toHaveBeenCalled());
    });

    it('moves at once for someone who asked for less motion', async () => {
      HTMLElement.prototype.animate = animate as never;
      window.matchMedia = (() => ({ matches: true })) as never;
      const history = open('/models?panel=model:a/b');
      fireEvent.click(await screen.findByText('Open hermes'));
      await waitFor(() => expect(history.get()).toBe('/models?panel=key:hermes'));
      expect(animate).not.toHaveBeenCalled();
    });

    it('forgets a move the panel did not show in time', () => {
      open();
      panel.push('key', 'hermes');
      expect(takePanelDirection()).toBe('forward');
      expect(takePanelDirection()).toBeNull();
      panel.back();
      const now = Date.now();
      vi.spyOn(Date, 'now').mockReturnValue(now + 5000);
      expect(takePanelDirection()).toBeNull();
    });
  });

  it('leaves focus on the page when its address changes and the panel shows the same thing', async () => {
    const history = open('/models?panel=model:a/b');
    await waitFor(() => expect(document.activeElement).toBe(dialog()));
    const row = screen.getByText('row');
    row.focus();
    history.set({ value: '/models?q=g&panel=model:a/b' });
    await waitFor(() => expect(screen.getByText('Title a/b')).toBeDefined());
    await new Promise((done) => setTimeout(done, 0));
    expect(document.activeElement).toBe(row);
    // Something else in the panel still takes focus.
    history.set({ value: '/models?q=g&panel=model:c/d' });
    await waitFor(() => expect(document.activeElement).toBe(dialog()));
  });

  it('takes focus on open, closes on Escape and gives focus back', async () => {
    const history = open();
    expect(isOpen()).toBe(false);
    expect(dialog().getAttribute('aria-hidden')).toBe('true');
    const row = screen.getByText('row');
    row.focus();
    fireEvent.click(row);
    await waitFor(() => expect(isOpen()).toBe(true));
    expect(history.get()).toBe('/models?q=x&panel=model:a/b');
    expect(document.activeElement).toBe(dialog());
    expect(screen.getByLabelText('Open as a page').getAttribute('href')).toBe('/models/a/b');
    // Escape in a dialog over the panel is for that dialog.
    fireEvent.keyDown(screen.getByLabelText('inside'), { key: 'Escape' });
    expect(isOpen()).toBe(true);
    const handled = new KeyboardEvent('keydown', { key: 'Escape', cancelable: true });
    handled.preventDefault();
    document.dispatchEvent(handled);
    expect(isOpen()).toBe(true);
    fireEvent.keyDown(dialog(), { key: 'Escape' });
    await waitFor(() => expect(isOpen()).toBe(false));
    expect(history.get()).toBe('/models?q=x');
    expect(document.activeElement).toBe(row);
  });

  it('goes further inside the panel, and back', async () => {
    const history = open();
    fireEvent.click(screen.getByText('row'));
    expect(screen.queryByText('← Opus')).toBeNull();
    fireEvent.click(await screen.findByText('Open hermes'));
    await waitFor(() => expect(history.get()).toContain('panel=key:hermes'));
    fireEvent.click(screen.getByText('← Opus'));
    await waitFor(() => expect(history.get()).toContain('panel=model:a/b'));
    fireEvent.click(screen.getByLabelText('Close'));
    await waitFor(() => expect(isOpen()).toBe(false));
  });

  it('leaves nothing behind in the history once closed', async () => {
    const history = open();
    fireEvent.click(screen.getByText('row'));
    fireEvent.click(await screen.findByText('Open hermes'));
    await waitFor(() => expect(history.get()).toContain('key:hermes'));
    // Shows another row without closing first.
    panel.show('model', 'c/d');
    await waitFor(() => expect(history.get()).toContain('model:c/d'));
    panel.close();
    await waitFor(() => expect(isOpen()).toBe(false));
    expect(history.get()).toBe('/models?q=x');
    history.forward();
    expect(history.get()).toContain('model:a/b');
  });

  it('closes on the page itself when a link opened it', async () => {
    const history = open('/models?q=x&panel=model:a/b');
    panel.show('model', 'c/d');
    fireEvent.click(await screen.findByText('Open hermes'));
    await waitFor(() => expect(history.get()).toContain('key:hermes'));
    panel.close();
    await waitFor(() => expect(history.get()).toBe('/models?q=x'));
  });

  it('asks before a draft is lost', async () => {
    open('/models?panel=model:a/b');
    setDirty(true);
    // Another view of the panel keeps the draft.
    fireEvent.click(screen.getByText('Open hermes'));
    await waitFor(() => expect(panel.view()?.kind).toBe('key'));
    fireEvent.click(screen.getByLabelText('Close'));
    fireEvent.click(await screen.findByText('Keep editing'));
    expect(isOpen()).toBe(true);
    expect(screen.queryByText('Discard your changes?')).toBeNull();

    // Escape and a click beside the modal keep the draft too.
    fireEvent.click(screen.getByLabelText('Close'));
    const question = await screen.findByRole('dialog', { name: 'Discard your changes?' });
    fireEvent.keyDown(question, { key: 'Enter' });
    expect(screen.queryByText('Discard your changes?')).not.toBeNull();
    fireEvent.keyDown(question, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByText('Discard your changes?')).toBeNull());
    expect(isOpen()).toBe(true);
    fireEvent.click(screen.getByLabelText('Close'));
    fireEvent.click((await screen.findByText('Discard your changes?')).closest('.modal-overlay')!);
    await waitFor(() => expect(screen.queryByText('Discard your changes?')).toBeNull());

    setFixable(true);
    fireEvent.click(screen.getByLabelText('Close'));
    await screen.findByText('Discard');
    // A click inside the modal keeps it open.
    fireEvent.click(screen.getByText('Discard your changes?'));
    expect(screen.queryByText('Discard your changes?')).not.toBeNull();
    expect(screen.queryByText('Save')).toBeNull();
    fireEvent.click(screen.getByText('Discard'));
    await waitFor(() => expect(isOpen()).toBe(false));
    expect(dirty()).toBe(false);
  });

  it('asks on the back button of the browser too, and saves on the way out', async () => {
    // The real history: only it can take back a step the browser already made.
    window.history.replaceState({ _depth: window.history.length - 1 }, '', '/models?q=x');
    render(() => (
      <Router>
        <Route path="*" component={Page} />
      </Router>
    ));
    fireEvent.click(screen.getByText('row'));
    await waitFor(() => expect(isOpen()).toBe(true));
    setDirty(true);
    save.mockResolvedValueOnce(false);
    panel.back();
    fireEvent.click(await screen.findByText('Save'));
    // The save failed: nothing is lost, the panel stays.
    await waitFor(() => expect(screen.queryByText('Discard your changes?')).toBeNull());
    expect(isOpen()).toBe(true);
    save.mockImplementationOnce(async () => {
      setDirty(false);
      return true;
    });
    panel.back();
    fireEvent.click(await screen.findByText('Save'));
    await waitFor(() => expect(isOpen()).toBe(false));
    expect(window.location.search).toBe('?q=x');
  });

  it('lets the browser ask when the tab closes with a draft', () => {
    open();
    const event = () => new Event('beforeunload', { cancelable: true });
    const clean = event();
    window.dispatchEvent(clean);
    expect(clean.defaultPrevented).toBe(false);
    setDirty(true);
    const lost = event();
    window.dispatchEvent(lost);
    expect(lost.defaultPrevented).toBe(true);
  });
});
