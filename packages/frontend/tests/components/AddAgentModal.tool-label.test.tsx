import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@solidjs/testing-library';

// The New key dialog with the real label editor and tool combobox (S9-D6).
const mockNavigate = vi.fn();
vi.mock('@solidjs/router', () => ({ useNavigate: () => mockNavigate }));

const mockCreateAgent = vi.fn();
vi.mock('../../src/services/api.js', () => ({
  createAgent: (...args: unknown[]) => mockCreateAgent(...args),
  getLabels: () => Promise.resolve([]),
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

const renderDialog = () => {
  const onClose = vi.fn();
  const result = render(() => <AddAgentModal open={true} onClose={onClose} />);
  const name = result.container.querySelector('#agent-name-input') as HTMLInputElement;
  return { ...result, onClose, name };
};

describe('New key dialog, tool label (S9-D6)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockCreateAgent.mockResolvedValue({ agent: { name: 'claude-code' }, apiKey: 'k' });
  });

  it('creates a key from a name and Enter, with no label', async () => {
    const { name } = renderDialog();
    fireEvent.input(name, { target: { value: 'quick' } });
    fireEvent.keyDown(name, { key: 'Enter' });
    await waitFor(() =>
      expect(mockCreateAgent).toHaveBeenCalledWith({
        name: 'quick',
        autofix_enabled: true,
        record_messages: true,
      }),
    );
  });

  it('suggests tool first when a label is added', async () => {
    const { container } = renderDialog();
    fireEvent.click(screen.getByText('Add label'));
    fireEvent.focus(container.querySelector('input[aria-label="Label name"]')!);
    await waitFor(() =>
      expect(
        Array.from(container.querySelectorAll('.header-combo__option-label')).map(
          (el) => el.textContent,
        ),
      ).toEqual(['tool', 'user', 'project', 'client', 'team']),
    );
  });

  it('creates a key with tool: claude-code picked from the list, named after it', async () => {
    const { container, name, onClose } = renderDialog();
    fireEvent.click(screen.getByText('Add label'));
    const labelName = container.querySelector('input[aria-label="Label name"]')!;
    fireEvent.input(labelName, { target: { value: 'tool' } });
    const value = container.querySelector('input[aria-label="Label value"]') as HTMLInputElement;
    fireEvent.input(value, { target: { value: 'claude' } });
    fireEvent.keyDown(value, { key: 'Enter' });
    expect(value.value).toBe('Claude Code');
    expect(name.value).toBe('Claude Code');
    // Escape on the open list does not close the dialog.
    fireEvent.click(value);
    fireEvent.keyDown(value, { key: 'Escape' });
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.keyDown(name, { key: 'Enter' });
    await waitFor(() =>
      expect(mockCreateAgent).toHaveBeenCalledWith({
        name: 'Claude Code',
        autofix_enabled: true,
        record_messages: true,
        labels: { tool: 'claude-code' },
      }),
    );
  });
});
