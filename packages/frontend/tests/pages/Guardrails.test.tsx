import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor, within } from '@solidjs/testing-library';
import {
  GUARDRAIL_CATEGORIES,
  guardrailProvidersIn,
  type GuardrailConnection,
} from 'manifest-shared';
import {
  card,
  cards,
  connection,
  dialog,
  field,
  lakera,
  loading,
  mocks,
  mountPage,
  renderPage,
  resetMocks,
  vercel,
} from './guardrails.mocks';

vi.mock('@solidjs/meta', async () => (await import('./guardrails.mocks')).metaMock());
vi.mock('@solidjs/router', async () => (await import('./guardrails.mocks')).routerMock());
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

  it('shows loading rows, then an empty state when nothing is connected', async () => {
    let resolve!: (list: GuardrailConnection[]) => void;
    mocks.list.mockReturnValue(new Promise((done) => (resolve = done)));
    await mountPage();
    expect(
      screen.getByRole('heading', { level: 2, name: 'My guardrail connections' }),
    ).toBeDefined();
    // The rows wait under the headings of the list.
    expect(within(loading()!).getByRole('columnheader', { name: 'Category' })).toBeDefined();
    // The catalogue does not wait for the list.
    expect(screen.getByRole('button', { name: 'Connect Presidio' })).toBeDefined();
    resolve([]);
    await waitFor(() => expect(screen.getByText('No guardrail connected yet')).toBeDefined());
    expect(screen.getByText('Connect one from the list below.')).toBeDefined();
    expect(screen.queryByRole('table')).toBeNull();
  });

  it('groups the guardrails by category, each with its title and what it is for', async () => {
    await renderPage();
    const categories = GUARDRAIL_CATEGORIES.filter((category) => category.id !== 'decision');
    for (const category of categories) {
      const section = screen.getByRole('region', { name: category.label });
      expect(within(section).getByText(category.description)).toBeDefined();
      expect(
        within(section)
          .getAllByRole('heading', { level: 3 })
          .map((heading) => heading.textContent),
      ).toEqual(guardrailProvidersIn(category.id).map((def) => def.name));
    }
    expect(cards()).toHaveLength(9);
    // The decision models have their own page.
    expect(screen.queryByText('Vercel AI Gateway')).toBeNull();
    expect(screen.queryByRole('region', { name: 'Decision models' })).toBeNull();
  });

  it('says everything about a guardrail on its card', async () => {
    await renderPage();
    const presidio = within(card('Presidio'));
    expect(presidio.getByText('Microsoft')).toBeDefined();
    expect(presidio.getByText(/personal data, run on your own servers/)).toBeDefined();
    expect(presidio.getByText('Self-hosted')).toBeDefined();
    const detects = presidio.getByRole('list', { name: 'What it looks for' });
    expect(within(detects).getAllByRole('listitem')).toHaveLength(6);
    expect(presidio.queryByText('Also for')).toBeNull();
    expect(presidio.queryByText(/connected$/)).toBeNull();
    expect(within(card('Llama Guard')).getByText('Open model')).toBeDefined();
    expect(within(card('Lakera Guard')).getByText('Hosted API')).toBeDefined();
    expect(within(card('Amazon Bedrock Guardrails')).getByText('Cloud service')).toBeDefined();
    expect(card('Presidio').querySelector('details')).toBeNull();
  });

  it('tags a guardrail with the other categories it serves', async () => {
    await renderPage();
    const also = within(card('Amazon Bedrock Guardrails')).getByRole('list', { name: 'Also for' });
    expect(
      within(also)
        .getAllByRole('listitem')
        .map((item) => item.textContent),
    ).toEqual(['Prompt injection', 'Data protection']);
  });

  it('shows the logo the app has for a vendor, and a letter for the others', async () => {
    await renderPage();
    const mark = (name: string) => card(name).querySelector('.guardrail-mark') as HTMLElement;
    expect(mark('Llama Guard').querySelector('img')!.getAttribute('src')).toBe(
      '/icons/providers/meta.svg',
    );
    expect(mark('Azure Prompt Shields').querySelector('img')!.getAttribute('src')).toBe(
      '/icons/azure.svg',
    );
    expect(mark('OpenAI Moderation').querySelector('svg')).not.toBeNull();
    expect(mark('Amazon Bedrock Guardrails').querySelector('svg')).not.toBeNull();
    expect(mark('Presidio').textContent).toBe('P');
    expect(mark('Lakera Guard').textContent).toBe('L');
    // A card draws its logo at the size of a provider card, and hides it from a screen reader.
    expect(mark('Presidio').style.width).toBe('24px');
    expect(mark('Presidio').classList.contains('guardrail-mark--lg')).toBe(true);
    expect(mark('Presidio').getAttribute('aria-hidden')).toBe('true');
    // No logo comes from another site.
    for (const image of document.querySelectorAll('img')) {
      expect(image.getAttribute('src')).toMatch(/^\/icons\//);
    }
  });

  it('links each card to the docs of its guardrail, in a new tab', async () => {
    await renderPage();
    const link = screen.getByRole('link', { name: 'Presidio docs (opens in a new tab)' });
    expect(link.getAttribute('href')).toBe('https://microsoft.github.io/presidio/');
    expect(link.getAttribute('target')).toBe('_blank');
    expect(link.getAttribute('rel')).toBe('noopener noreferrer');
  });

  it('lists the connected guardrails with their actions', async () => {
    const unknown = connection({ id: 'g-new', provider: 'from_the_future' as never, name: 'New' });
    await renderPage([connection(), lakera, vercel, unknown]);
    const table = screen.getByRole('table');
    expect(
      within(table)
        .getAllByRole('columnheader')
        .map((header) => header.textContent),
    ).toEqual(['Connection', 'Guardrail', 'Category', 'Status', 'Used by', 'Actions']);
    const rows = within(table).getAllByRole('row').slice(1);
    // A decision model is on its own page, a service this dashboard does not know is nowhere.
    expect(rows).toHaveLength(2);
    const first = within(rows[0]!);
    expect(first.getByText('Personal data')).toBeDefined();
    expect(rows[0]!.textContent).toContain('Presidio · Microsoft');
    expect(first.getByText('Data protection')).toBeDefined();
    expect(first.getByText('Active')).toBeDefined();
    expect(first.getByText('Not used')).toBeDefined();
    expect(rows[0]!.querySelector('.guardrail-mark')!.textContent).toBe('P');
    expect((rows[0]!.querySelector('.guardrail-mark') as HTMLElement).style.width).toBe('20px');
    expect(first.getByRole('button', { name: 'Test Personal data' })).toBeDefined();
    expect(first.getByRole('button', { name: 'Edit Personal data' })).toBeDefined();
    expect(first.getByRole('button', { name: 'Remove Personal data' })).toBeDefined();
    expect(rows[1]!.textContent).toContain('Lakera Guard · Lakera');
    expect(within(rows[1]!).getByText('Prompt injection')).toBeDefined();
    expect(screen.queryByText('New')).toBeNull();
    expect(screen.queryByText('Decisions')).toBeNull();
    expect(within(card('Presidio')).getByText('1 connected')).toBeDefined();
    expect(within(card('Llama Guard')).queryByText(/connected$/)).toBeNull();
    // A short list is not capped.
    expect(screen.queryByRole('button', { name: /^Show / })).toBeNull();
  });

  it('caps a long list of connections in its card, and opens it on demand', async () => {
    const many = Array.from({ length: 7 }, (_, index) =>
      connection({ id: `g-${index}`, name: `Guardrail ${index}` }),
    );
    await renderPage(many);
    const panel = document.querySelector('.connections-panel') as HTMLElement;
    const viewport = panel.querySelector('.connections-panel__viewport') as HTMLElement;
    const scroller = panel.querySelector('.connections-panel__body') as HTMLElement;
    expect(panel.classList.contains('connections-panel--collapsed')).toBe(true);
    // Scrolled to the end, the fade over the last row goes.
    fireEvent.scroll(scroller);
    expect(viewport.classList.contains('scroll-panel--at-bottom')).toBe(true);
    const toggle = screen.getByRole('button', { name: 'Show all 7 connections' });
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(toggle.getAttribute('aria-controls')).toBe(scroller.id);
    scroller.scrollTop = 40;
    fireEvent.click(toggle);
    expect(panel.classList.contains('connections-panel--collapsed')).toBe(false);
    expect(scroller.scrollTop).toBe(0);
    expect(viewport.classList.contains('scroll-panel--at-bottom')).toBe(false);
    expect(toggle.textContent).toBe('Show less');
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    fireEvent.click(toggle);
    expect(panel.classList.contains('connections-panel--collapsed')).toBe(true);
  });

  it('offers to try again when the list cannot be read', async () => {
    mocks.list.mockRejectedValueOnce(new Error('boom'));
    await mountPage();
    await waitFor(() => expect(screen.getByRole('alert')).toBeDefined());
    expect(screen.getByText(/Your guardrails could not be loaded/)).toBeDefined();
    // The catalogue stays usable.
    expect(screen.getAllByRole('button', { name: /^Connect / })).toHaveLength(9);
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
