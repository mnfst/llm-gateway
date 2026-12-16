import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@solidjs/testing-library';
import { createSignal } from 'solid-js';

const mockNavigate = vi.fn();
vi.mock('@solidjs/router', () => ({
  useNavigate: () => mockNavigate,
}));

const mockCreateAgent = vi.fn();
vi.mock('../../src/services/api.js', () => ({
  createAgent: (...args: unknown[]) => mockCreateAgent(...args),
}));

vi.mock('../../src/services/toast-store.js', () => ({
  toast: { error: vi.fn(), success: vi.fn(), warning: vi.fn() },
}));

const mockMarkAgentCreated = vi.fn();
vi.mock('../../src/services/recent-agents.js', () => ({
  markAgentCreated: (...args: unknown[]) => mockMarkAgentCreated(...args),
}));

const mockRefreshAgents = vi.fn();
vi.mock('../../src/services/sse.js', () => ({
  refreshAgents: (...args: unknown[]) => mockRefreshAgents(...args),
}));

// Deployment mode drives the logs storage note in the toggle description.
let mockIsSelfHosted = false;
vi.mock('../../src/services/setup-status.js', () => ({
  checkIsSelfHosted: () => Promise.resolve(mockIsSelfHosted),
}));

// The Labels field has its own tests (LabelEditor.test.tsx). The stub starts
// valid and empty, like a new key, and lets a test report labels or an error.
vi.mock('../../src/components/LabelEditor.jsx', () => ({
  default: (props: {
    onChange: (s: { labels: Record<string, string>; valid: boolean }) => void;
    disabled?: boolean;
  }) => {
    props.onChange({ labels: {}, valid: true });
    return (
      <div data-testid="label-editor" data-disabled={String(!!props.disabled)}>
        <button
          data-testid="labels-valid"
          onClick={() =>
            props.onChange({ labels: { project: 'weflayr', client: 'Acme Corp' }, valid: true })
          }
        />
        <button
          data-testid="labels-full"
          onClick={() =>
            props.onChange({
              labels: Object.fromEntries(Array.from({ length: 10 }, (_, i) => [`n${i}`, 'v'])),
              valid: true,
            })
          }
        />
        <button
          data-testid="labels-tool-claude-code"
          onClick={() => props.onChange({ labels: { tool: 'claude-code' }, valid: true })}
        />
        <button
          data-testid="labels-tool-codex"
          onClick={() => props.onChange({ labels: { tool: 'codex' }, valid: true })}
        />
        <button
          data-testid="labels-tool-unknown"
          onClick={() => props.onChange({ labels: { tool: 'cursor' }, valid: true })}
        />
        <button
          data-testid="labels-invalid"
          onClick={() => props.onChange({ labels: {}, valid: false })}
        />
      </div>
    );
  },
}));

import AddAgentModal from '../../src/components/AddAgentModal';
import { toast } from '../../src/services/toast-store.js';

const renderOpen = () => {
  const onClose = vi.fn();
  const result = render(() => <AddAgentModal open={true} onClose={onClose} />);
  const input = result.container.querySelector('.modal-card__input') as HTMLInputElement;
  const createBtn = screen.getByText('Create');
  return { ...result, onClose, input, createBtn };
};

describe('AddAgentModal', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockIsSelfHosted = false;
    mockCreateAgent.mockResolvedValue({ agent: { name: 'new-agent' }, apiKey: 'key-1' });
  });

  it('renders nothing when closed', () => {
    const { container } = render(() => <AddAgentModal open={false} onClose={() => {}} />);
    expect(container.querySelector('.modal-card')).toBeNull();
  });

  it('renders the dialog title and description when open', () => {
    const { container } = renderOpen();
    expect(container.textContent).toContain('New key');
    expect(container.textContent).toContain('Name your key to start tracking');
  });

  it('puts the key name first, then the labels, and focuses the name', async () => {
    const { input } = renderOpen();
    expect(input.id).toBe('agent-name-input');
    expect(
      input.compareDocumentPosition(screen.getByTestId('label-editor')) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    await vi.waitFor(() => expect(document.activeElement).toBe(input));
  });

  it('shows the labels directly, with no More options disclosure and no Tool field', () => {
    const { container } = renderOpen();
    expect(screen.queryByRole('button', { name: 'More options' })).toBeNull();
    expect(container.textContent).not.toContain('Tool (optional)');
    expect(container.querySelector('.add-agent-labels')!.textContent).toContain(
      'Optional. Group and filter spend by tool, project, client, team or user.',
    );
  });

  it('creates a key from a name alone and Enter, with no tool and no label', async () => {
    const { input } = renderOpen();
    fireEvent.input(input, { target: { value: 'quick' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    await vi.waitFor(() =>
      expect(mockNavigate).toHaveBeenCalledWith('/keys/new-agent', {
        state: { newApiKey: 'key-1' },
      }),
    );
    expect(mockCreateAgent).toHaveBeenCalledTimes(1);
    expect(mockCreateAgent).toHaveBeenCalledWith({
      name: 'quick',
      autofix_enabled: true,
      record_messages: true,
    });
  });

  it('creates directly with the legal line as the consent act (no dialog)', async () => {
    const { input, createBtn } = renderOpen();
    // Autofix defaults on, so the Terms/Privacy legal line is visible.
    expect(document.body.textContent).toContain('you agree to Manifest');
    expect(document.querySelector('a[href="https://manifest.build/terms"]')).not.toBeNull();
    expect(document.querySelector('a[href="https://manifest.build/privacy"]')).not.toBeNull();

    fireEvent.input(input, { target: { value: 'first-agent' } });
    fireEvent.click(createBtn);
    await vi.waitFor(() => expect(mockCreateAgent).toHaveBeenCalled());
    expect(screen.queryByText('Enable hosted Autofix?')).toBeNull();
  });

  it('hides the legal line when Autofix is toggled off and still creates', async () => {
    const { container, input, createBtn } = renderOpen();
    fireEvent.click(container.querySelector('.settings-switch')!);
    expect(document.body.textContent).not.toContain('you agree to Manifest');

    fireEvent.input(input, { target: { value: 'disabled-agent' } });
    fireEvent.click(createBtn);
    await vi.waitFor(() => expect(mockCreateAgent).toHaveBeenCalled());
    expect(mockCreateAgent).toHaveBeenCalledWith(
      expect.objectContaining({ autofix_enabled: false }),
    );
  });

  describe('create races', () => {
    it('issues one create for rapid double submits', async () => {
      let resolveCreate!: (v: { agent: { name: string }; apiKey: string }) => void;
      mockCreateAgent.mockReturnValue(
        new Promise<{ agent: { name: string }; apiKey: string }>((r) => (resolveCreate = r)),
      );
      const { input, createBtn } = renderOpen();
      fireEvent.input(input, { target: { value: 'double-clicked' } });
      fireEvent.click(createBtn);
      fireEvent.click(createBtn);
      fireEvent.click(createBtn);

      resolveCreate({ agent: { name: 'double-clicked' }, apiKey: 'key-1' });
      await vi.waitFor(() => expect(mockCreateAgent).toHaveBeenCalled());
      expect(mockCreateAgent).toHaveBeenCalledTimes(1);
    });
  });

  it('keeps Create disabled until a non-blank name is entered', () => {
    const { input, createBtn } = renderOpen();
    expect((createBtn as HTMLButtonElement).disabled).toBe(true);
    fireEvent.input(input, { target: { value: '  ' } });
    expect((createBtn as HTMLButtonElement).disabled).toBe(true);
    fireEvent.input(input, { target: { value: 'x' } });
    expect((createBtn as HTMLButtonElement).disabled).toBe(false);
  });

  it('does not submit when name is whitespace only', () => {
    const { input, createBtn } = renderOpen();
    fireEvent.input(input, { target: { value: '   ' } });
    fireEvent.click(createBtn);
    expect(mockCreateAgent).not.toHaveBeenCalled();
  });

  it("opens the key's page with its secret, where Connect a tool shows it", async () => {
    const { input, createBtn, onClose } = renderOpen();
    fireEvent.input(input, { target: { value: 'agent-a' } });
    fireEvent.click(createBtn);
    await vi.waitFor(() => {
      expect(mockNavigate).toHaveBeenCalledWith('/keys/new-agent', {
        state: { newApiKey: 'key-1' },
      });
    });
    expect(mockMarkAgentCreated).toHaveBeenCalledWith('new-agent');
    expect(onClose).toHaveBeenCalled();
  });

  it('refreshes the key list as soon as creation succeeds', async () => {
    const { input, createBtn } = renderOpen();
    fireEvent.input(input, { target: { value: 'agent-a' } });
    fireEvent.click(createBtn);

    await vi.waitFor(() => {
      expect(mockRefreshAgents).toHaveBeenCalledTimes(1);
    });
  });

  it('falls back to the typed name when the server omits the slug', async () => {
    mockCreateAgent.mockResolvedValue({ apiKey: 'k' });
    const { input, createBtn } = renderOpen();
    fireEvent.input(input, { target: { value: 'Typed Name' } });
    fireEvent.click(createBtn);
    await vi.waitFor(() => {
      expect(mockMarkAgentCreated).toHaveBeenCalledWith('Typed Name');
      expect(mockNavigate).toHaveBeenCalledWith(
        `/keys/${encodeURIComponent('Typed Name')}`,
        expect.anything(),
      );
    });
  });

  it('sends toggled-off Autofix and recording when the user flips them', async () => {
    const { input, createBtn } = renderOpen();
    // Both switches default on; flip each off before creating.
    const switches = Array.from(
      document.querySelectorAll('.settings-switch'),
    ) as HTMLButtonElement[];
    // Order in the modal: Autofix, then Enable logs.
    expect(switches.length).toBeGreaterThanOrEqual(2);
    fireEvent.click(switches[0]!);
    fireEvent.click(switches[1]!);
    fireEvent.input(input, { target: { value: 'typed' } });
    fireEvent.click(createBtn);
    await vi.waitFor(() => {
      expect(mockCreateAgent).toHaveBeenCalledWith({
        name: 'typed',
        autofix_enabled: false,
        record_messages: false,
      });
    });
  });

  it('labels the logs toggle and shows the cloud storage note', async () => {
    renderOpen();
    expect(screen.getByText('Enable logs')).toBeTruthy();
    await vi.waitFor(() =>
      expect(document.body.textContent).toContain('Logs are stored in your Manifest workspace.'),
    );
  });

  it('shows the machine-local storage note on self-hosted', async () => {
    mockIsSelfHosted = true;
    renderOpen();
    await vi.waitFor(() =>
      expect(document.body.textContent).toContain('Logs stay in your own database.'),
    );
  });

  it('disables the input and shows a spinner while creating', async () => {
    let resolveCreate: (v: unknown) => void;
    mockCreateAgent.mockReturnValue(
      new Promise((r) => {
        resolveCreate = r;
      }),
    );
    const { container, input, createBtn } = renderOpen();
    fireEvent.input(input, { target: { value: 'slow' } });
    fireEvent.click(createBtn);
    await vi.waitFor(() => {
      expect(input.disabled).toBe(true);
      expect(container.querySelector('.spinner')).not.toBeNull();
    });
    resolveCreate!({ agent: { name: 'slow' }, apiKey: 'k' });
  });

  it('does not navigate after the create resolves if the modal was dismissed mid-request (overlay)', async () => {
    let resolveCreate: (v: unknown) => void;
    mockCreateAgent.mockReturnValue(
      new Promise((r) => {
        resolveCreate = r;
      }),
    );
    const { container, input } = renderOpen();
    fireEvent.input(input, { target: { value: 'dismissed' } });
    fireEvent.click(screen.getByText('Create'));
    await vi.waitFor(() => expect(mockCreateAgent).toHaveBeenCalled());

    // User dismisses the modal (overlay click) while the request is still pending.
    fireEvent.click(container.querySelector('.modal-overlay')!);

    // Now the in-flight request resolves — the post-success side effects and the
    // navigation must be skipped because the user already dismissed the modal.
    resolveCreate!({ agent: { name: 'dismissed' }, apiKey: 'k' });
    await Promise.resolve();
    await Promise.resolve();

    expect(mockNavigate).not.toHaveBeenCalled();
    expect(mockMarkAgentCreated).not.toHaveBeenCalled();
  });

  it('does not navigate after the create resolves if the modal was dismissed mid-request (Escape)', async () => {
    let resolveCreate: (v: unknown) => void;
    mockCreateAgent.mockReturnValue(
      new Promise((r) => {
        resolveCreate = r;
      }),
    );
    const { input } = renderOpen();
    fireEvent.input(input, { target: { value: 'esc-dismissed' } });
    fireEvent.click(screen.getByText('Create'));
    await vi.waitFor(() => expect(mockCreateAgent).toHaveBeenCalled());

    // Escape dismisses the modal while the create is still pending.
    fireEvent.keyDown(input, { key: 'Escape' });

    resolveCreate!({ agent: { name: 'esc-dismissed' }, apiKey: 'k' });
    await Promise.resolve();
    await Promise.resolve();

    expect(mockNavigate).not.toHaveBeenCalled();
    expect(mockMarkAgentCreated).not.toHaveBeenCalled();
  });

  it('still navigates on a normal (non-dismissed) successful create', async () => {
    // Guards against the dismissal flag wrongly suppressing a clean success: a
    // second create after a prior dismissal must reset the flag and navigate.
    const { input } = renderOpen();
    fireEvent.input(input, { target: { value: 'clean' } });
    fireEvent.keyDown(input, { key: 'Escape' });
    fireEvent.input(input, { target: { value: 'clean' } });
    fireEvent.click(screen.getByText('Create'));
    await vi.waitFor(() => {
      expect(mockNavigate).toHaveBeenCalledWith('/keys/new-agent', {
        state: { newApiKey: 'key-1' },
      });
    });
  });

  it('does not navigate or mark created when createAgent rejects', async () => {
    mockCreateAgent.mockRejectedValue(new Error('boom'));
    const { input, createBtn } = renderOpen();
    fireEvent.input(input, { target: { value: 'fails' } });
    fireEvent.click(createBtn);
    await vi.waitFor(() => {
      expect(mockCreateAgent).toHaveBeenCalled();
    });
    expect(mockMarkAgentCreated).not.toHaveBeenCalled();
    expect(mockNavigate).not.toHaveBeenCalled();
  });

  it('creates the agent on Enter from the name input', async () => {
    const { input } = renderOpen();
    fireEvent.input(input, { target: { value: 'enter-agent' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    await vi.waitFor(() => {
      expect(mockCreateAgent).toHaveBeenCalledWith(
        expect.objectContaining({ name: 'enter-agent' }),
      );
    });
  });

  it('does not create on Enter when focus is not the name input', () => {
    const { container, input } = renderOpen();
    fireEvent.input(input, { target: { value: 'x' } });
    // Enter dispatched on the dialog (not an input element) is ignored.
    fireEvent.keyDown(container.querySelector('.modal-card')!, { key: 'Enter' });
    expect(mockCreateAgent).not.toHaveBeenCalled();
  });

  it('closes and resets the form on Escape', () => {
    const { container, input, onClose } = renderOpen();
    fireEvent.input(input, { target: { value: 'abc' } });
    fireEvent.keyDown(input, { key: 'Escape' });
    expect(onClose).toHaveBeenCalled();
  });

  it('closes and resets the form on overlay click', () => {
    const { container, onClose } = renderOpen();
    const overlay = container.querySelector('.modal-overlay')!;
    fireEvent.click(overlay);
    expect(onClose).toHaveBeenCalled();
  });

  it('does not close when the modal card itself is clicked', () => {
    const { container, onClose } = renderOpen();
    fireEvent.click(container.querySelector('.modal-card')!);
    expect(onClose).not.toHaveBeenCalled();
  });

  describe('labels', () => {
    it('shows a Labels field and sends no labels by default', async () => {
      const { container, input, createBtn } = renderOpen();
      expect(container.querySelector('.add-agent-labels')!.textContent).toContain('Labels');
      expect(screen.getByTestId('label-editor')).toBeTruthy();
      fireEvent.input(input, { target: { value: 'plain' } });
      fireEvent.click(createBtn);
      await vi.waitFor(() => expect(mockCreateAgent).toHaveBeenCalled());
      expect(mockCreateAgent.mock.calls[0]![0]).not.toHaveProperty('labels');
    });

    it('sends the labels the editor reports', async () => {
      const { input, createBtn } = renderOpen();
      fireEvent.input(input, { target: { value: 'labelled' } });
      fireEvent.click(screen.getByTestId('labels-valid'));
      fireEvent.click(createBtn);
      await vi.waitFor(() => expect(mockCreateAgent).toHaveBeenCalled());
      expect(mockCreateAgent).toHaveBeenCalledWith(
        expect.objectContaining({ labels: { project: 'weflayr', client: 'Acme Corp' } }),
      );
    });

    it('keeps Create disabled while a label row is invalid, and Enter does nothing', () => {
      const { input, createBtn } = renderOpen();
      fireEvent.input(input, { target: { value: 'labelled' } });
      fireEvent.click(screen.getByTestId('labels-invalid'));
      expect((createBtn as HTMLButtonElement).disabled).toBe(true);
      fireEvent.keyDown(input, { key: 'Enter' });
      expect(mockCreateAgent).not.toHaveBeenCalled();
    });

    it('does not create on an Enter that a combobox already used to pick a suggestion', () => {
      const { container, input } = renderOpen();
      fireEvent.input(input, { target: { value: 'labelled' } });
      const event = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true });
      event.preventDefault();
      input.dispatchEvent(event);
      expect(mockCreateAgent).not.toHaveBeenCalled();
      expect(container.querySelector('.modal-card')).not.toBeNull();
    });
  });

  describe('the tool label (S9-D6)', () => {
    it('sends the tool label with no tool field: the server gives the key its tool', async () => {
      const { input, createBtn } = renderOpen();
      fireEvent.click(screen.getByTestId('labels-tool-claude-code'));
      fireEvent.input(input, { target: { value: 'coder' } });
      fireEvent.click(createBtn);
      await vi.waitFor(() =>
        expect(mockCreateAgent).toHaveBeenCalledWith({
          name: 'coder',
          autofix_enabled: true,
          record_messages: true,
          labels: { tool: 'claude-code' },
        }),
      );
    });

    it('names an unnamed key after a known tool, and follows a second tool', () => {
      const { input } = renderOpen();
      fireEvent.click(screen.getByTestId('labels-tool-claude-code'));
      expect(input.value).toBe('Claude Code');
      fireEvent.click(screen.getByTestId('labels-tool-codex'));
      expect(input.value).toBe('Codex');
    });

    it('keeps a name the user typed, and does not refill a name cleared by hand', () => {
      const { input } = renderOpen();
      fireEvent.input(input, { target: { value: 'my-app' } });
      fireEvent.click(screen.getByTestId('labels-tool-claude-code'));
      expect(input.value).toBe('my-app');
      fireEvent.input(input, { target: { value: '' } });
      fireEvent.click(screen.getByTestId('labels-valid'));
      expect(input.value).toBe('');
    });

    it('leaves the name alone for a tool value that names no known tool', () => {
      const { input } = renderOpen();
      fireEvent.click(screen.getByTestId('labels-tool-unknown'));
      expect(input.value).toBe('');
    });

    it('names the key again after a reopen', () => {
      const onClose = vi.fn();
      const [open, setOpen] = createSignal(true);
      const { container } = render(() => <AddAgentModal open={open()} onClose={onClose} />);
      fireEvent.click(screen.getByTestId('labels-tool-claude-code'));
      const input = () => container.querySelector('#agent-name-input') as HTMLInputElement;
      fireEvent.keyDown(input(), { key: 'Escape' });
      setOpen(false);
      setOpen(true);
      fireEvent.click(screen.getByTestId('labels-tool-codex'));
      expect(input().value).toBe('Codex');
    });

    it('warns with the notice the server sends', async () => {
      const notice = 'Something the server says.';
      mockCreateAgent.mockResolvedValue({ agent: { name: 'full' }, apiKey: 'k', notice });
      const { input, createBtn } = renderOpen();
      fireEvent.input(input, { target: { value: 'full' } });
      fireEvent.click(createBtn);
      await vi.waitFor(() => expect(toast.warning).toHaveBeenCalledWith(notice));
    });
  });
});
