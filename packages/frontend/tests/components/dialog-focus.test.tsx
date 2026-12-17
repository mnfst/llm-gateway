import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, fireEvent, waitFor } from '@solidjs/testing-library';
import { createSignal, Show, type JSX } from 'solid-js';

vi.mock('@solidjs/router', () => ({ useNavigate: () => vi.fn() }));
vi.mock('../../src/services/api.js', () => ({
  bulkUpdateTags: vi.fn().mockResolvedValue({ updated: 1, changed: 1 }),
  createAgent: vi.fn(),
  getAgents: vi.fn().mockResolvedValue({ agents: [] }),
  getTags: vi.fn().mockResolvedValue([]),
}));
vi.mock('../../src/services/toast-store.js', () => ({
  toast: { error: vi.fn(), success: vi.fn(), warning: vi.fn() },
}));
vi.mock('../../src/services/recent-agents.js', () => ({ markAgentCreated: vi.fn() }));
vi.mock('../../src/services/sse.js', () => ({ refreshAgents: vi.fn() }));
vi.mock('../../src/services/setup-status.js', () => ({
  checkIsSelfHosted: () => Promise.resolve(false),
}));

import AddAgentModal from '../../src/components/AddAgentModal';
import BulkTagsModal from '../../src/components/BulkTagsModal';
import LimitRuleModal from '../../src/components/LimitRuleModal';

/**
 * A page with the button that opens the dialog. Clicking the button focuses
 * it first, as a real click does, so the dialog has an opener to return to.
 */
function renderWithOpener(dialog: (open: () => boolean, close: () => void) => JSX.Element) {
  const [open, setOpen] = createSignal(false);
  render(() => (
    <>
      <button data-testid="opener" onClick={() => setOpen(true)}>
        Open
      </button>
      {dialog(open, () => setOpen(false))}
    </>
  ));
  const opener = document.querySelector('[data-testid="opener"]') as HTMLButtonElement;
  opener.focus();
  fireEvent.click(opener);
  return { opener, isOpen: open };
}

const dialog = () => document.querySelector('[role="dialog"]') as HTMLElement | null;

function expectFocusCycle(opener: HTMLElement, isOpen: () => boolean, menuFirst = false) {
  expect(dialog()).not.toBeNull();
  expect(dialog()!.contains(document.activeElement)).toBe(true);
  if (menuFirst) {
    // The focused tag-name field shows its suggestions: the first Escape
    // closes that menu only, the second one the dialog.
    expect(dialog()!.querySelector('[role="listbox"]')).not.toBeNull();
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    expect(dialog()!.querySelector('[role="listbox"]')).toBeNull();
    expect(isOpen()).toBe(true);
  }
  fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
  expect(isOpen()).toBe(false);
  expect(dialog()).toBeNull();
  expect(document.activeElement).toBe(opener);
}

describe('dialog focus: in on open, Escape closes, back to the opener', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
  });

  it('bulk Add tag dialog focuses its first field', () => {
    const { opener, isOpen } = renderWithOpener((open, close) => (
      <Show when={open()}>
        <BulkTagsModal mode="add" agents={['a']} onClose={close} onDone={vi.fn()} />
      </Show>
    ));
    expect(document.activeElement?.getAttribute('aria-label')).toBe('Tag name');
    expectFocusCycle(opener, isOpen, true);
  });

  it('bulk Remove tag dialog focuses its name field', () => {
    const { opener, isOpen } = renderWithOpener((open, close) => (
      <Show when={open()}>
        <BulkTagsModal mode="remove" agents={['a']} onClose={close} onDone={vi.fn()} />
      </Show>
    ));
    expect(document.activeElement?.getAttribute('aria-label')).toBe('Tag name');
    expectFocusCycle(opener, isOpen, true);
  });

  it('New key dialog focuses the key name', () => {
    const { opener, isOpen } = renderWithOpener((open, close) => (
      <AddAgentModal open={open()} onClose={close} />
    ));
    expect(document.activeElement?.id).toBe('agent-name-input');
    expectFocusCycle(opener, isOpen);
  });

  it('limit dialog focuses its first field', () => {
    const { opener, isOpen } = renderWithOpener((open, close) => (
      <LimitRuleModal open={open()} onClose={close} onSave={vi.fn()} />
    ));
    expect(document.activeElement?.id).toBe('limit-metric-select');
    expectFocusCycle(opener, isOpen);
  });

  it('sends focus to the main content when a done bulk change removes its opener', async () => {
    const [open, setOpen] = createSignal(false);
    const [selected, setSelected] = createSignal(true);
    render(() => (
      <>
        <main id="main-content">Keys</main>
        <Show when={selected()}>
          <button data-testid="opener" onClick={() => setOpen(true)}>
            Remove tag
          </button>
        </Show>
        <Show when={open()}>
          <BulkTagsModal
            mode="remove"
            agents={['a']}
            onClose={() => setOpen(false)}
            onDone={() => {
              setOpen(false);
              setSelected(false);
            }}
          />
        </Show>
      </>
    ));
    const opener = document.querySelector('[data-testid="opener"]') as HTMLButtonElement;
    opener.focus();
    fireEvent.click(opener);
    fireEvent.input(document.activeElement!, { target: { value: 'team' } });
    fireEvent.click(dialog()!.querySelector('.btn--primary')!);
    await waitFor(() => expect(document.activeElement?.id).toBe('main-content'));
  });

  it('keeps Tab inside the bulk dialog', () => {
    renderWithOpener((open, close) => (
      <Show when={open()}>
        <BulkTagsModal mode="remove" agents={['a']} onClose={close} onDone={vi.fn()} />
      </Show>
    ));
    const focusables = dialog()!.querySelectorAll<HTMLElement>('input, button:not([disabled])');
    const last = focusables[focusables.length - 1]!;
    last.focus();
    fireEvent.keyDown(last, { key: 'Tab' });
    expect(document.activeElement).toBe(focusables[0]);
  });
});
