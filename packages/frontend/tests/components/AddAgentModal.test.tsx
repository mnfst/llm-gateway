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

vi.mock('../../src/components/AgentTypeSelect.jsx', () => ({
  default: (props: any) => (
    <div
      data-testid="agent-type-picker"
      data-category={props.category ?? ''}
      data-platform={props.platform ?? ''}
      data-disabled={String(!!props.disabled)}
    >
      <button data-testid="pick-app" onClick={() => props.onCategoryChange('app')}>
        App
      </button>
      <button data-testid="pick-platform" onClick={() => props.onPlatformChange('langchain')}>
        P
      </button>
      <button data-testid="pick-claude-code" onClick={() => props.onPlatformChange('claude-code')}>
        C
      </button>
    </div>
  ),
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
          data-testid="labels-invalid"
          onClick={() => props.onChange({ labels: {}, valid: false })}
        />
      </div>
    );
  },
}));

vi.mock('manifest-shared', async (importOriginal) => ({
  ...(await importOriginal<typeof import('manifest-shared')>()),
  PLATFORMS_BY_CATEGORY: {
    personal: ['openclaw', 'hermes', 'other'],
    app: ['openai-sdk', 'vercel-ai-sdk', 'langchain', 'other'],
    coding: ['claude-code', 'other'],
  },
}));

import AddAgentModal from '../../src/components/AddAgentModal';
import { toast } from '../../src/services/toast-store.js';

const renderOpen = () => {
  const onClose = vi.fn();
  const result = render(() => <AddAgentModal open={true} onClose={onClose} />);
  const input = result.container.querySelector('.modal-card__input') as HTMLInputElement;
  const createBtn = screen.getByText('Create');
  const moreToggle = screen.getByRole('button', { name: 'More options' });
  const morePanel = result.container.querySelector('#add-agent-more-panel') as HTMLElement;
  // The tool and the labels live under the closed "More options" disclosure.
  const openMore = () => fireEvent.click(moreToggle);
  return { ...result, onClose, input, createBtn, moreToggle, morePanel, openMore };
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

  it('puts the key name first, before More options, and focuses it', async () => {
    const { input, moreToggle } = renderOpen();
    expect(input.id).toBe('agent-name-input');
    expect(
      input.compareDocumentPosition(moreToggle) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    await vi.waitFor(() => expect(document.activeElement).toBe(input));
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

  describe('More options', () => {
    it('starts closed, with the tool and the labels hidden behind it', () => {
      const { moreToggle, morePanel } = renderOpen();
      expect(moreToggle.getAttribute('aria-expanded')).toBe('false');
      expect(moreToggle.getAttribute('aria-controls')).toBe('add-agent-more-panel');
      expect(morePanel.hidden).toBe(true);
      expect(morePanel.contains(screen.getByTestId('agent-type-picker'))).toBe(true);
      expect(morePanel.contains(screen.getByTestId('label-editor'))).toBe(true);
    });

    it('opens and closes from its button, a native keyboard-operable control', () => {
      const { moreToggle, morePanel, openMore } = renderOpen();
      expect(moreToggle.tagName).toBe('BUTTON');
      expect(moreToggle.getAttribute('type')).toBe('button');
      openMore();
      expect(moreToggle.getAttribute('aria-expanded')).toBe('true');
      expect(morePanel.hidden).toBe(false);
      expect(morePanel.textContent).toContain('Tool (optional)');
      expect(morePanel.textContent).toContain("You can also pick it later on the key's page.");
      fireEvent.click(moreToggle);
      expect(morePanel.hidden).toBe(true);
    });

    it('keeps a tool and labels picked before it is closed again', async () => {
      const { container, input, createBtn, openMore, moreToggle } = renderOpen();
      openMore();
      fireEvent.click(container.querySelector('[data-testid="pick-claude-code"]')!);
      fireEvent.click(screen.getByTestId('labels-valid'));
      fireEvent.click(moreToggle);
      fireEvent.input(input, { target: { value: 'kept' } });
      fireEvent.click(createBtn);
      await vi.waitFor(() =>
        expect(mockCreateAgent).toHaveBeenCalledWith(
          expect.objectContaining({
            agent_platform: 'claude-code',
            labels: { project: 'weflayr', client: 'Acme Corp', tool: 'claude-code' },
          }),
        ),
      );
    });

    it('stays open while a label row is invalid', () => {
      const { moreToggle, morePanel, openMore } = renderOpen();
      openMore();
      fireEvent.click(screen.getByTestId('labels-invalid'));
      fireEvent.click(moreToggle);
      expect(morePanel.hidden).toBe(false);
      expect(moreToggle.getAttribute('aria-expanded')).toBe('true');
    });

    it('closes again when the dialog is dismissed and reopened', () => {
      const { input, moreToggle, morePanel, openMore } = renderOpen();
      openMore();
      fireEvent.keyDown(input, { key: 'Escape' });
      expect(morePanel.hidden).toBe(true);
      expect(moreToggle.getAttribute('aria-expanded')).toBe('false');
    });

    it('does not create when Enter activates the More options button', () => {
      const { input, moreToggle } = renderOpen();
      fireEvent.input(input, { target: { value: 'x' } });
      fireEvent.keyDown(moreToggle, { key: 'Enter' });
      expect(mockCreateAgent).not.toHaveBeenCalled();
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

  it('sends the selected category and platform in the createAgent payload', async () => {
    const { container, input, createBtn, openMore } = renderOpen();
    openMore();
    fireEvent.click(container.querySelector('[data-testid="pick-app"]')!);
    fireEvent.click(container.querySelector('[data-testid="pick-platform"]')!);
    fireEvent.input(input, { target: { value: 'typed' } });
    fireEvent.click(createBtn);
    await vi.waitFor(() => {
      expect(mockCreateAgent).toHaveBeenCalledWith({
        name: 'typed',
        agent_category: 'app',
        agent_platform: 'langchain',
        autofix_enabled: true,
        record_messages: true,
        labels: { tool: 'langchain' },
      });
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
    it('shows a Labels field under More options and sends no labels by default', async () => {
      const { input, createBtn, openMore, morePanel } = renderOpen();
      openMore();
      expect(morePanel.textContent).toContain('Labels');
      expect(screen.getByTestId('label-editor')).toBeTruthy();
      fireEvent.input(input, { target: { value: 'plain' } });
      fireEvent.click(createBtn);
      await vi.waitFor(() => expect(mockCreateAgent).toHaveBeenCalled());
      expect(mockCreateAgent.mock.calls[0]![0]).not.toHaveProperty('labels');
    });

    it('sends the labels the editor reports', async () => {
      const { input, createBtn, openMore } = renderOpen();
      openMore();
      fireEvent.input(input, { target: { value: 'labelled' } });
      fireEvent.click(screen.getByTestId('labels-valid'));
      fireEvent.click(createBtn);
      await vi.waitFor(() => expect(mockCreateAgent).toHaveBeenCalled());
      expect(mockCreateAgent).toHaveBeenCalledWith(
        expect.objectContaining({ labels: { project: 'weflayr', client: 'Acme Corp' } }),
      );
    });

    it('keeps Create disabled while a label row is invalid, and Enter does nothing', () => {
      const { input, createBtn, openMore } = renderOpen();
      openMore();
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

  describe('tool (optional)', () => {
    it('starts with no tool and creates a key with a name only', async () => {
      const { container, input, createBtn, morePanel } = renderOpen();
      const picker = container.querySelector('[data-testid="agent-type-picker"]')!;
      expect(picker.getAttribute('data-category')).toBe('');
      expect(picker.getAttribute('data-platform')).toBe('');
      expect(morePanel.textContent).toContain('Tool (optional)');
      fireEvent.input(input, { target: { value: 'no-tool' } });
      fireEvent.click(createBtn);
      await vi.waitFor(() => expect(mockCreateAgent).toHaveBeenCalled());
      const payload = mockCreateAgent.mock.calls[0]![0];
      expect(payload).not.toHaveProperty('agent_platform');
      expect(payload).not.toHaveProperty('agent_category');
      expect(payload).not.toHaveProperty('labels');
    });

    it('names an unnamed key after the tool, and follows a second pick', () => {
      const { container, input, openMore } = renderOpen();
      openMore();
      fireEvent.click(container.querySelector('[data-testid="pick-platform"]')!);
      expect(input.value).toBe('LangChain');
      fireEvent.click(container.querySelector('[data-testid="pick-claude-code"]')!);
      expect(input.value).toBe('Claude Code');
    });

    it('keeps a name the user typed when a tool is picked', () => {
      const { container, input, openMore } = renderOpen();
      openMore();
      fireEvent.input(input, { target: { value: 'my-app' } });
      fireEvent.click(container.querySelector('[data-testid="pick-platform"]')!);
      expect(input.value).toBe('my-app');
    });

    it('says the key gets tool: <platform>, and sends it with the other labels', async () => {
      const { container, input, createBtn, openMore } = renderOpen();
      openMore();
      fireEvent.click(container.querySelector('[data-testid="pick-claude-code"]')!);
      expect(screen.getByTestId('new-key-tool-label').textContent).toBe(
        'The key also gets the label tool: claude-code.',
      );
      fireEvent.click(screen.getByTestId('labels-valid'));
      fireEvent.input(input, { target: { value: 'coder' } });
      fireEvent.click(createBtn);
      await vi.waitFor(() =>
        expect(mockCreateAgent).toHaveBeenCalledWith(
          expect.objectContaining({
            agent_platform: 'claude-code',
            labels: { project: 'weflayr', client: 'Acme Corp', tool: 'claude-code' },
          }),
        ),
      );
    });

    it('keeps the tool without the label on a key with 10 labels, and says so (LEAD-D22)', async () => {
      const notice =
        'The key already holds 10 labels, so it does not get the label tool: claude-code.';
      mockCreateAgent.mockResolvedValue({ agent: { name: 'full' }, apiKey: 'k', notice });
      const { container, input, createBtn, openMore } = renderOpen();
      openMore();
      fireEvent.click(container.querySelector('[data-testid="pick-claude-code"]')!);
      fireEvent.click(screen.getByTestId('labels-full'));
      expect(screen.getByTestId('new-key-tool-label').textContent).toBe(notice);
      fireEvent.input(input, { target: { value: 'full' } });
      fireEvent.click(createBtn);
      await vi.waitFor(() => expect(toast.warning).toHaveBeenCalledWith(notice));
      const payload = mockCreateAgent.mock.calls[0]![0];
      expect(payload.agent_platform).toBe('claude-code');
      expect(Object.keys(payload.labels)).toHaveLength(10);
      expect(payload.labels).not.toHaveProperty('tool');
    });
  });
});
