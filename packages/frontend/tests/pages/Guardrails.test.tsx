import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor, within } from '@solidjs/testing-library';
import { GUARDRAIL_PROVIDERS, type GuardrailConnection } from 'manifest-shared';
import {
  connection,
  dialog,
  field,
  lakera,
  mocks,
  mountPage,
  renderPage,
  resetMocks,
} from './guardrails.mocks';

vi.mock('@solidjs/meta', async () => (await import('./guardrails.mocks')).metaMock());
vi.mock('../../src/services/api/guardrails.js', async () =>
  (await import('./guardrails.mocks')).apiMock(),
);
vi.mock('../../src/services/toast-store.js', async () =>
  (await import('./guardrails.mocks')).toastMock(),
);

beforeEach(resetMocks);

describe('Guardrails page', () => {
  it('says what a guardrail is and where it is used', async () => {
    await renderPage();
    expect(screen.getByRole('heading', { level: 1, name: 'Guardrails' })).toBeDefined();
    expect(document.title).toBe('Guardrails - Manifest');
    expect(screen.getByText(/check a request before it reaches a model/)).toBeDefined();
    expect(screen.getByText(/add it as a step in a key's Workflow tab\.$/)).toBeDefined();
  });

  it('shows a loading line, then an empty state when nothing is connected', async () => {
    let resolve!: (list: GuardrailConnection[]) => void;
    mocks.list.mockReturnValue(new Promise((done) => (resolve = done)));
    await mountPage();
    expect(screen.getByRole('status').textContent).toContain('Loading...');
    // The catalogue does not wait for the list.
    expect(screen.getByRole('button', { name: 'Connect Presidio' })).toBeDefined();
    resolve([]);
    await waitFor(() => expect(screen.getByText('No guardrail connected yet')).toBeDefined());
    expect(screen.getByText('Connect one from the list below.')).toBeDefined();
    expect(screen.queryByRole('table')).toBeNull();
  });

  it('lists the catalogue in its order, with everything a card says', async () => {
    await renderPage();
    const cards = [...document.querySelectorAll('.guardrail-card')] as HTMLElement[];
    expect(cards.map((card) => card.querySelector('h3')!.textContent)).toEqual(
      GUARDRAIL_PROVIDERS.map((def) => def.name),
    );
    const presidio = within(cards[2]!);
    expect(presidio.getByText('Microsoft')).toBeDefined();
    expect(presidio.getByText(/personal data, run on your own servers/)).toBeDefined();
    expect(presidio.getByText('Self-hosted')).toBeDefined();
    expect(presidio.getByText('Masks, removes or blocks what it finds')).toBeDefined();
    expect(within(presidio.getByRole('list')).getAllByRole('listitem')).toHaveLength(6);
    expect(cards[2]!.querySelector('.guardrail-mark')!.textContent).toBe('Pr');
    expect(within(cards[0]!).getByText('Blocks what it flags')).toBeDefined();
    expect(within(cards[0]!).getByText('Open model')).toBeDefined();
    expect(within(cards[3]!).getByText('Hosted API')).toBeDefined();
    expect(within(cards[4]!).getByText('Cloud service')).toBeDefined();
    expect(presidio.queryByText(/connected$/)).toBeNull();
  });

  it('links each card to the docs of its guardrail, in a new tab', async () => {
    await renderPage();
    const link = screen.getByRole('link', { name: 'Presidio docs (opens in a new tab)' });
    expect(link.getAttribute('href')).toBe('https://microsoft.github.io/presidio/');
    expect(link.getAttribute('target')).toBe('_blank');
    expect(link.getAttribute('rel')).toBe('noopener noreferrer');
    expect(document.querySelector('img')).toBeNull();
  });

  it('lists the connected guardrails with their actions', async () => {
    const unknown = connection({ id: 'g-new', provider: 'from_the_future' as never, name: 'New' });
    await renderPage([connection(), lakera, unknown]);
    const rows = within(screen.getByRole('table')).getAllByRole('row').slice(1);
    expect(rows).toHaveLength(2);
    const first = within(rows[0]!);
    expect(first.getByText('Personal data')).toBeDefined();
    expect(rows[0]!.textContent).toContain('Presidio · Microsoft');
    expect(first.getByText('Lists the sensitive values it finds')).toBeDefined();
    expect(first.getByRole('button', { name: 'Test Personal data' })).toBeDefined();
    expect(first.getByRole('button', { name: 'Edit Personal data' })).toBeDefined();
    expect(first.getByRole('button', { name: 'Remove Personal data' })).toBeDefined();
    expect(rows[1]!.textContent).toContain('Lakera Guard · Lakera');
    expect(within(rows[1]!).getByText('Says if the text is flagged, and why')).toBeDefined();
    expect(screen.queryByText('New')).toBeNull();
    const cards = [...document.querySelectorAll('.guardrail-card')] as HTMLElement[];
    expect(within(cards[2]!).getByText('1 connected')).toBeDefined();
    expect(within(cards[0]!).queryByText(/connected$/)).toBeNull();
  });

  it('offers to try again when the list cannot be read', async () => {
    mocks.list.mockRejectedValueOnce(new Error('boom'));
    await mountPage();
    await waitFor(() => expect(screen.getByRole('alert')).toBeDefined());
    expect(screen.getByText(/Your guardrails could not be loaded/)).toBeDefined();
    // The catalogue stays usable.
    expect(screen.getAllByRole('button', { name: /^Connect / })).toHaveLength(5);
    mocks.list.mockResolvedValue([lakera]);
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(screen.getByText('Injection shield')).toBeDefined());
    expect(screen.queryByRole('alert')).toBeNull();
  });
});

describe('Guardrails page: dialogs', () => {
  it('takes the focus, closes on Escape and gives the focus back', async () => {
    await renderPage();
    const opener = screen.getByRole('button', { name: 'Connect Presidio' });
    opener.focus();
    fireEvent.click(opener);
    expect(dialog()!.getAttribute('aria-modal')).toBe('true');
    expect(dialog()!.getAttribute('aria-labelledby')).toBe('guardrail-form-title');
    expect(document.activeElement).toBe(field('guardrail-name'));
    fireEvent.keyDown(document.activeElement!, { key: 'a' });
    expect(dialog()).not.toBeNull();
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    expect(dialog()).toBeNull();
    expect(document.activeElement).toBe(opener);
  });

  it('closes the test and the remove dialogs on Escape too, and removes nothing', async () => {
    await renderPage([lakera]);
    fireEvent.click(screen.getByRole('button', { name: 'Test Injection shield' }));
    expect(dialog()!.getAttribute('aria-labelledby')).toBe('guardrail-test-title');
    expect(document.activeElement).toBe(field('guardrail-test-text'));
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    expect(dialog()).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Remove Injection shield' }));
    expect(dialog()!.getAttribute('aria-labelledby')).toBe('guardrail-remove-title');
    // The safe button has the focus: Enter on a fresh dialog removes nothing.
    expect(document.activeElement!.textContent).toBe('Cancel');
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    expect(dialog()).toBeNull();
    expect(mocks.remove).not.toHaveBeenCalled();
  });

  it('closes on Escape when the focus is outside the dialog, unless the key was handled', async () => {
    await renderPage();
    fireEvent.click(screen.getByRole('button', { name: 'Connect Presidio' }));
    const handled = new KeyboardEvent('keydown', {
      key: 'Escape',
      bubbles: true,
      cancelable: true,
    });
    handled.preventDefault();
    document.body.dispatchEvent(handled);
    expect(dialog()).not.toBeNull();
    fireEvent.keyDown(document.body, { key: 'Escape' });
    expect(dialog()).toBeNull();
    // The listener goes with the dialog.
    fireEvent.keyDown(document.body, { key: 'Escape' });
    expect(dialog()).toBeNull();
  });

  it('closes on a click on the backdrop, not on a drag that ends there', async () => {
    await renderPage();
    fireEvent.click(screen.getByRole('button', { name: 'Connect Presidio' }));
    const backdrop = document.querySelector('.modal-overlay') as HTMLElement;
    // A selection dragged out of a field: pressed in the card, released on the backdrop.
    fireEvent.mouseDown(field('guardrail-name')!);
    fireEvent.click(backdrop);
    expect(dialog()).not.toBeNull();
    // A click inside the card reaches the backdrop too, and closes nothing.
    fireEvent.mouseDown(backdrop);
    fireEvent.click(field('guardrail-name')!);
    expect(dialog()).not.toBeNull();
    fireEvent.mouseDown(backdrop);
    fireEvent.click(backdrop);
    expect(dialog()).toBeNull();
  });
});
