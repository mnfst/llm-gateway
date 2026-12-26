import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@solidjs/testing-library';
import { createSignal } from 'solid-js';

const mockNavigate = vi.fn();
vi.mock('@solidjs/router', () => ({
  useNavigate: () => mockNavigate,
}));

const mockCreateAgent = vi.fn();
const mockGetAgents = vi.fn();
vi.mock('../../src/services/api.js', () => ({
  createAgent: (...args: unknown[]) => mockCreateAgent(...args),
  getAgents: (...args: unknown[]) => mockGetAgents(...args),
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
      <button id={props.id} data-testid="picker-trigger" onClick={() => props.onOpenChange(true)}>
        Platform menu
      </button>
      <button data-testid="picker-close" onClick={() => props.onOpenChange(false)}>
        close menu
      </button>
      <input
        data-testid="picker-escape-owner"
        onKeyDown={(e) => {
          if (e.key === 'Escape') e.preventDefault();
        }}
      />
    </div>
  ),
}));

// The Tags field has its own tests (TagEditor.test.tsx). The stub starts
// valid and empty, like a new key, and lets a test report tags or an error.
vi.mock('../../src/components/TagEditor.jsx', () => ({
  default: (props: {
    onChange: (s: { tags: Record<string, string>; valid: boolean }) => void;
    disabled?: boolean;
  }) => {
    props.onChange({ tags: {}, valid: true });
    return (
      <div data-testid="tag-editor" data-disabled={String(!!props.disabled)}>
        <button
          data-testid="tags-valid"
          onClick={() =>
            props.onChange({ tags: { project: 'weflayr', client: 'Acme Corp' }, valid: true })
          }
        />
        <button
          data-testid="tags-invalid"
          onClick={() => props.onChange({ tags: {}, valid: false })}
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
  return { ...result, onClose, input, createBtn };
};

describe('AddAgentModal', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockIsSelfHosted = false;
    mockGetAgents.mockResolvedValue({ agents: [] });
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

  it("opens the key's page with its secret, where Connect a platform shows it", async () => {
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
    const { container, input, createBtn } = renderOpen();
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

  it('names the platform picker with its Platform label', () => {
    const { container } = renderOpen();
    const label = container.querySelector('label[for="new-key-platform"]')!;
    expect(label.textContent?.trim()).toBe('Platform');
    expect(screen.getByLabelText('Platform')).toBe(screen.getByTestId('picker-trigger'));
  });

  it('leaves Escape to the platform menu while it is open', () => {
    const { input, onClose } = renderOpen();
    fireEvent.click(screen.getByTestId('picker-trigger'));
    fireEvent.keyDown(input, { key: 'Escape' });
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId('picker-close'));
    fireEvent.keyDown(input, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('keeps the dialog open when the picker already handled the Escape', () => {
    const { onClose } = renderOpen();
    fireEvent.keyDown(screen.getByTestId('picker-escape-owner'), { key: 'Escape' });
    expect(onClose).not.toHaveBeenCalled();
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

  describe('layout', () => {
    it('puts the key name first and the platform second', () => {
      const { container, input } = renderOpen();
      const picker = container.querySelector('[data-testid="agent-type-picker"]')!;
      expect(input.compareDocumentPosition(picker) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    });

    it('keeps tags and switches in a closed Advanced settings section', () => {
      const { container } = renderOpen();
      const toggle = screen.getByRole('button', { name: 'Advanced settings' });
      const panel = container.querySelector('#add-agent-advanced') as HTMLElement;
      expect(toggle.getAttribute('aria-controls')).toBe('add-agent-advanced');
      expect(toggle.getAttribute('aria-expanded')).toBe('false');
      expect(panel.hidden).toBe(true);
      expect(panel.contains(screen.getByTestId('tag-editor'))).toBe(true);
      expect(panel.querySelector('.settings-switch')).not.toBeNull();

      fireEvent.click(toggle);
      expect(toggle.getAttribute('aria-expanded')).toBe('true');
      expect(panel.hidden).toBe(false);
      expect(container.querySelector('.add-agent-advanced__caret--open')).not.toBeNull();
      expect(panel.textContent).toContain(
        'Optional. Tags let you see the total cost of all keys of one project, client or team.',
      );

      fireEvent.click(toggle);
      expect(panel.hidden).toBe(true);
    });

    it('keeps the consent line on screen while the Autofix switch is folded away', () => {
      const { container } = renderOpen();
      const panel = container.querySelector('#add-agent-advanced') as HTMLElement;
      const legal = container.querySelector('.add-agent-legal')!;
      expect(panel.hidden).toBe(true);
      expect(panel.contains(legal)).toBe(false);
      expect(legal.textContent).toContain('Autofix is on.');
    });

    it('holds the section open while a tag row is invalid', () => {
      const { container } = renderOpen();
      const toggle = screen.getByRole('button', { name: 'Advanced settings' });
      const panel = container.querySelector('#add-agent-advanced') as HTMLElement;
      fireEvent.click(screen.getByTestId('tags-invalid'));
      expect(panel.hidden).toBe(false);
      expect(toggle.getAttribute('aria-expanded')).toBe('true');
      // The cause of the disabled Create button cannot be folded away.
      fireEvent.click(toggle);
      expect(panel.hidden).toBe(false);
      fireEvent.click(screen.getByTestId('tags-valid'));
      expect(panel.hidden).toBe(true);
    });

    it('closes the section again after a dismissal', () => {
      const { container } = renderOpen();
      fireEvent.click(screen.getByRole('button', { name: 'Advanced settings' }));
      fireEvent.click(container.querySelector('.modal-overlay')!);
      expect((container.querySelector('#add-agent-advanced') as HTMLElement).hidden).toBe(true);
    });
  });

  describe('tags', () => {
    it('shows a Tags field and sends no tags by default', async () => {
      const { input, createBtn } = renderOpen();
      expect(document.body.textContent).toContain('Tags');
      expect(screen.getByTestId('tag-editor')).toBeTruthy();
      fireEvent.input(input, { target: { value: 'plain' } });
      fireEvent.click(createBtn);
      await vi.waitFor(() => expect(mockCreateAgent).toHaveBeenCalled());
      expect(mockCreateAgent.mock.calls[0]![0]).not.toHaveProperty('tags');
    });

    it('sends the tags the editor reports', async () => {
      const { input, createBtn } = renderOpen();
      fireEvent.input(input, { target: { value: 'tagged' } });
      fireEvent.click(screen.getByTestId('tags-valid'));
      fireEvent.click(createBtn);
      await vi.waitFor(() => expect(mockCreateAgent).toHaveBeenCalled());
      expect(mockCreateAgent).toHaveBeenCalledWith(
        expect.objectContaining({ tags: { project: 'weflayr', client: 'Acme Corp' } }),
      );
    });

    it('keeps Create disabled while a tag row is invalid, and Enter does nothing', () => {
      const { input, createBtn } = renderOpen();
      fireEvent.input(input, { target: { value: 'tagged' } });
      fireEvent.click(screen.getByTestId('tags-invalid'));
      expect((createBtn as HTMLButtonElement).disabled).toBe(true);
      fireEvent.keyDown(input, { key: 'Enter' });
      expect(mockCreateAgent).not.toHaveBeenCalled();
    });

    it('does not create on an Enter that a combobox already used to pick a suggestion', () => {
      const { container, input } = renderOpen();
      fireEvent.input(input, { target: { value: 'tagged' } });
      const event = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true });
      event.preventDefault();
      input.dispatchEvent(event);
      expect(mockCreateAgent).not.toHaveBeenCalled();
      expect(container.querySelector('.modal-card')).not.toBeNull();
    });
  });

  describe('platform (optional)', () => {
    it('starts with no platform and creates a key with a name only', async () => {
      const { container, input, createBtn } = renderOpen();
      const picker = container.querySelector('[data-testid="agent-type-picker"]')!;
      expect(picker.getAttribute('data-category')).toBe('');
      expect(picker.getAttribute('data-platform')).toBe('');
      // The hint under the label says the field is optional and what it changes.
      expect(document.body.textContent).toContain('Platform');
      expect(document.body.textContent).toContain(
        'Optional. Shows the setup steps for this platform.',
      );
      fireEvent.input(input, { target: { value: 'no-platform' } });
      fireEvent.click(createBtn);
      await vi.waitFor(() => expect(mockCreateAgent).toHaveBeenCalled());
      const payload = mockCreateAgent.mock.calls[0]![0];
      expect(payload).not.toHaveProperty('agent_platform');
      expect(payload).not.toHaveProperty('agent_category');
      expect(payload).not.toHaveProperty('tags');
    });

    it('names an unnamed key after the platform, and follows a second pick', () => {
      const { container, input } = renderOpen();
      fireEvent.click(container.querySelector('[data-testid="pick-platform"]')!);
      expect(input.value).toBe('LangChain');
      fireEvent.click(container.querySelector('[data-testid="pick-claude-code"]')!);
      expect(input.value).toBe('Claude Code');
    });

    it('suggests a name no key holds yet when a key already has the platform name', async () => {
      mockGetAgents.mockResolvedValue({
        agents: [{ agent_name: 'claude-code' }, { agent_name: 'claude-code-2' }],
      });
      const { container, input } = renderOpen();
      await vi.waitFor(() => expect(mockGetAgents).toHaveBeenCalled());
      await Promise.resolve();
      fireEvent.click(container.querySelector('[data-testid="pick-claude-code"]')!);
      expect(input.value).toBe('Claude Code 3');
      // A second pick still renames the key it named.
      fireEvent.click(container.querySelector('[data-testid="pick-platform"]')!);
      expect(input.value).toBe('LangChain');
    });

    it('keeps suggesting the plain platform name when the key list cannot be read', async () => {
      mockGetAgents.mockRejectedValue(new Error('down'));
      const { container, input } = renderOpen();
      await vi.waitFor(() => expect(mockGetAgents).toHaveBeenCalled());
      fireEvent.click(container.querySelector('[data-testid="pick-claude-code"]')!);
      expect(input.value).toBe('Claude Code');
    });

    it('keeps a name the user typed when a platform is picked', () => {
      const { container, input } = renderOpen();
      fireEvent.input(input, { target: { value: 'my-app' } });
      fireEvent.click(container.querySelector('[data-testid="pick-platform"]')!);
      expect(input.value).toBe('my-app');
      fireEvent.click(container.querySelector('[data-testid="pick-claude-code"]')!);
      expect(input.value).toBe('my-app');
    });

    it('sends the platform as its own field, never as a tag, and shows no notice', async () => {
      mockCreateAgent.mockResolvedValue({ agent: { name: 'coder' }, apiKey: 'k' });
      const { container, input, createBtn } = renderOpen();
      fireEvent.click(container.querySelector('[data-testid="pick-claude-code"]')!);
      expect(screen.queryByTestId('new-key-tool-tag')).toBeNull();
      fireEvent.click(screen.getByTestId('tags-valid'));
      fireEvent.input(input, { target: { value: 'coder' } });
      fireEvent.click(createBtn);
      await vi.waitFor(() =>
        expect(mockCreateAgent).toHaveBeenCalledWith(
          expect.objectContaining({
            agent_platform: 'claude-code',
            tags: { project: 'weflayr', client: 'Acme Corp' },
          }),
        ),
      );
      await vi.waitFor(() => expect(mockNavigate).toHaveBeenCalled());
      expect(toast.warning).not.toHaveBeenCalled();
    });
  });
});
