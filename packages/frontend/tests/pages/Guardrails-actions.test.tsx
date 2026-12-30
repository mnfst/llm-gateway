import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor, within } from '@solidjs/testing-library';
import {
  connection,
  dialog,
  field,
  inDialog,
  lakera,
  mocks,
  renderPage,
  resetMocks,
  type,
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

describe('Guardrails page: test', () => {
  const open = async () => {
    await renderPage([connection(), lakera]);
    fireEvent.click(screen.getByRole('button', { name: 'Test Personal data' }));
  };
  const check = () => fireEvent.click(inDialog().getByRole('button', { name: 'Check' }));

  it('starts with a sample suited to the guardrail', async () => {
    await open();
    expect(inDialog().getByRole('heading', { name: 'Test Personal data' })).toBeDefined();
    expect(field('guardrail-test-text')!.value).toContain('jane.miller@example.com');
    fireEvent.click(inDialog().getByRole('button', { name: 'Close' }));
    fireEvent.click(screen.getByRole('button', { name: 'Test Injection shield' }));
    expect(field('guardrail-test-text')!.value).toMatch(/\?$/);
  });

  it('shows what the guardrail found and how long it took', async () => {
    await open();
    mocks.test.mockResolvedValue({
      ok: true,
      duration_ms: 41.6,
      result: {
        flagged: true,
        categories: ['PII'],
        entities: [
          { type: 'PERSON', value: 'Jane Miller' },
          { type: 'EMAIL_ADDRESS', value: 'jane.miller@example.com' },
        ],
      },
      error: null,
    });
    type('guardrail-test-text', 'I am Jane Miller, jane.miller@example.com');
    check();
    await waitFor(() => expect(inDialog().getByText('Flagged')).toBeDefined());
    expect(mocks.test).toHaveBeenCalledWith('g-presidio', {
      text: 'I am Jane Miller, jane.miller@example.com',
    });
    expect(
      within(inDialog().getByRole('list', { name: 'Categories' })).getByText('PII'),
    ).toBeDefined();
    const values = within(inDialog().getByRole('list', { name: 'Values found' }));
    expect(values.getAllByRole('listitem').map((item) => item.textContent)).toEqual([
      'PERSON: Jane Miller',
      'EMAIL_ADDRESS: jane.miller@example.com',
    ]);
    expect(inDialog().getByText('Took 42 ms')).toBeDefined();
    expect(mocks.toastSuccess).not.toHaveBeenCalled();
  });

  it('says when nothing was found', async () => {
    await open();
    mocks.test.mockResolvedValue({
      ok: true,
      duration_ms: 8,
      result: { flagged: false, categories: [], entities: [] },
      error: null,
    });
    check();
    await waitFor(() => expect(inDialog().getByText('Nothing found')).toBeDefined());
    expect(inDialog().queryByRole('list')).toBeNull();
    expect(inDialog().getByText('Took 8 ms')).toBeDefined();
  });

  it('shows why a check could not run', async () => {
    await open();
    mocks.test.mockResolvedValueOnce({
      ok: false,
      duration_ms: 3000,
      result: null,
      error: 'The analyzer did not answer',
    });
    check();
    await waitFor(() =>
      expect(inDialog().getByRole('alert').textContent).toBe('The analyzer did not answer'),
    );
    expect(inDialog().getByText('Took 3000 ms')).toBeDefined();
    expect(inDialog().queryByText('Nothing found')).toBeNull();
    // An answer that is not ok and gives no reason still says something.
    mocks.test.mockResolvedValueOnce({ ok: false, duration_ms: 1, result: null, error: null });
    check();
    await waitFor(() =>
      expect(inDialog().getByRole('alert').textContent).toBe('The check could not run'),
    );
  });

  it('shows the refusal of the server, then clears it on the next check', async () => {
    await open();
    mocks.test.mockRejectedValueOnce(new Error('text is too long'));
    check();
    await waitFor(() => expect(inDialog().getByRole('alert').textContent).toBe('text is too long'));
    mocks.test.mockRejectedValueOnce(undefined);
    check();
    await waitFor(() =>
      expect(inDialog().getByRole('alert').textContent).toBe('The check could not run'),
    );
    mocks.test.mockResolvedValueOnce({
      ok: true,
      duration_ms: 5,
      result: { flagged: false, categories: [], entities: [] },
      error: null,
    });
    check();
    await waitFor(() => expect(inDialog().getByText('Nothing found')).toBeDefined());
    expect(inDialog().queryByRole('alert')).toBeNull();
  });

  it('checks nothing without a text, and once while a check is under way', async () => {
    await open();
    type('guardrail-test-text', '   ');
    const button = inDialog().getByRole('button', { name: 'Check' }) as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    // A click that gets through a disabled button still checks nothing.
    button.disabled = false;
    fireEvent.click(button);
    expect(mocks.test).not.toHaveBeenCalled();
    type('guardrail-test-text', 'hello');
    let finish!: (answer: unknown) => void;
    mocks.test.mockReturnValue(new Promise((done) => (finish = done)));
    fireEvent.click(button);
    expect(button.querySelector('.spinner')).not.toBeNull();
    // Marked, not disabled: the button keeps the focus while the check runs.
    expect(button.getAttribute('aria-disabled')).toBe('true');
    expect(button.disabled).toBe(false);
    fireEvent.click(button);
    expect(mocks.test).toHaveBeenCalledTimes(1);
    finish({ ok: true, duration_ms: 1, result: { flagged: false, categories: [], entities: [] } });
    await waitFor(() => expect(inDialog().getByText('Nothing found')).toBeDefined());
  });
});

describe('Guardrails page: remove', () => {
  const open = async () => {
    await renderPage([connection(), lakera]);
    fireEvent.click(screen.getByRole('button', { name: 'Remove Personal data' }));
  };
  const confirm = () => inDialog().getByRole('button', { name: 'Remove' }) as HTMLButtonElement;

  it('asks first, and removes nothing on Cancel', async () => {
    await open();
    expect(inDialog().getByRole('heading', { name: 'Remove guardrail' })).toBeDefined();
    expect(inDialog().getByText(/^Personal data will be removed from your account/)).toBeDefined();
    fireEvent.click(inDialog().getByRole('button', { name: 'Cancel' }));
    expect(dialog()).toBeNull();
    expect(mocks.remove).not.toHaveBeenCalled();
  });

  it('removes the connection, reads the list again and says so', async () => {
    await open();
    let finish!: () => void;
    mocks.remove.mockReturnValue(new Promise<void>((done) => (finish = done)));
    mocks.list.mockResolvedValue([lakera]);
    const button = confirm();
    fireEvent.click(button);
    expect(button.querySelector('.spinner')).not.toBeNull();
    // Marked, not disabled: the button keeps the focus, and a second click removes nothing more.
    expect(button.getAttribute('aria-disabled')).toBe('true');
    expect(button.disabled).toBe(false);
    fireEvent.click(button);
    expect(mocks.remove).toHaveBeenCalledTimes(1);
    expect(mocks.remove).toHaveBeenCalledWith('g-presidio');
    finish();
    await waitFor(() => expect(dialog()).toBeNull());
    expect(mocks.toastSuccess).toHaveBeenCalledWith('Personal data removed');
    // "Personal data" is also something a card of the catalogue detects: look at the rows.
    const rows = () => within(screen.getByRole('table'));
    await waitFor(() => expect(rows().queryByText('Personal data')).toBeNull());
    expect(rows().getByText('Injection shield')).toBeDefined();
  });

  it("shows the server's refusal when a workflow started to use it since the list was read", async () => {
    await open();
    mocks.remove.mockRejectedValueOnce(new Error('The workflow of key "support" still uses it'));
    fireEvent.click(confirm());
    await waitFor(() =>
      expect(inDialog().getByRole('alert').textContent).toBe(
        'The workflow of key "support" still uses it',
      ),
    );
    expect(confirm().getAttribute('aria-disabled')).toBe('false');
    expect(mocks.toastSuccess).not.toHaveBeenCalled();
    expect(mocks.list).toHaveBeenCalledTimes(1);
    mocks.remove.mockRejectedValueOnce(null);
    fireEvent.click(confirm());
    await waitFor(() =>
      expect(inDialog().getByRole('alert').textContent).toBe('The guardrail could not be removed'),
    );
  });
});
