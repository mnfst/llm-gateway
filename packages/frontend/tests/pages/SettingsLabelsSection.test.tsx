import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@solidjs/testing-library';
import { createSignal } from 'solid-js';

const mockUpdateAgent = vi.fn();
const mockGetLabels = vi.fn();
vi.mock('../../src/services/api.js', () => ({
  updateAgent: (...args: unknown[]) => mockUpdateAgent(...args),
  getLabels: (...args: unknown[]) => mockGetLabels(...args),
}));

const mockToastSuccess = vi.fn();
vi.mock('../../src/services/toast-store.js', () => ({
  toast: { success: (...args: unknown[]) => mockToastSuccess(...args), error: vi.fn() },
}));

import SettingsLabelsSection, { sameLabels } from '../../src/pages/SettingsLabelsSection';
import {
  agentPlatform,
  agentCategory,
  setAgentPlatform,
} from '../../src/services/agent-platform-store';

const valueInputs = () =>
  Array.from(document.querySelectorAll('input[aria-label="Label value"]')) as HTMLInputElement[];
const saveButton = () => screen.getByText('Save labels').closest('button') as HTMLButtonElement;

describe('sameLabels', () => {
  it('compares pairs whatever their order', () => {
    expect(sameLabels({ a: '1', b: '2' }, { b: '2', a: '1' })).toBe(true);
    expect(sameLabels({ a: '1' }, { a: '2' })).toBe(false);
    expect(sameLabels({ a: '1' }, { a: '1', b: '2' })).toBe(false);
    expect(sameLabels({ a: '1' }, { b: '1' })).toBe(false);
  });
});

describe('SettingsLabelsSection', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetLabels.mockResolvedValue([]);
  });

  const renderSection = (initial: Record<string, string> | undefined, loaded = true) => {
    const [agentName, setAgentName] = createSignal('labelled');
    const [isLoaded, setLoaded] = createSignal(loaded);
    const onSaved = vi.fn();
    const result = render(() => (
      <SettingsLabelsSection
        agentName={agentName}
        labels={() => initial}
        loaded={isLoaded}
        onSaved={onSaved}
      />
    ));
    return { ...result, onSaved, setAgentName, setLoaded };
  };

  it('shows a placeholder until the key is loaded, then the key labels', () => {
    const { container, setLoaded } = renderSection({ project: 'weflayr' }, false);
    expect(container.querySelector('.skeleton')).not.toBeNull();
    setLoaded(true);
    expect(valueInputs().map((i) => i.value)).toEqual(['weflayr']);
  });

  it('links each saved label to its label page', () => {
    renderSection({ project: 'weflayr', client: 'Acme Corp' });
    const pages = screen.getByTestId('settings-label-pages');
    expect(
      Array.from(pages.querySelectorAll('a.label-chip'), (a) => a.getAttribute('href')),
    ).toEqual(['/labels/client/Acme%20Corp', '/labels/project/weflayr']);
  });

  it('shows no label links for a key without labels', () => {
    renderSection({});
    expect(screen.queryByTestId('settings-label-pages')).toBeNull();
  });

  it('keeps Save disabled while nothing changed', () => {
    renderSection({ project: 'weflayr', client: 'acme' });
    expect(saveButton().disabled).toBe(true);
  });

  it('saves the edited labels and reloads the key', async () => {
    mockUpdateAgent.mockResolvedValue({ labels: { project: 'manifest' } });
    const { onSaved } = renderSection({ project: 'weflayr', client: 'acme' });
    fireEvent.click(screen.getByLabelText('Remove label client'));
    fireEvent.input(valueInputs()[0]!, { target: { value: 'manifest' } });
    expect(saveButton().disabled).toBe(false);
    fireEvent.click(saveButton());
    await waitFor(() =>
      expect(mockUpdateAgent).toHaveBeenCalledWith('labelled', { labels: { project: 'manifest' } }),
    );
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(mockToastSuccess).toHaveBeenCalledWith('Labels saved');
    // The saved labels are the new baseline: nothing left to save.
    await waitFor(() => expect(saveButton().disabled).toBe(true));
  });

  it('falls back to the sent labels when the answer carries none', async () => {
    mockUpdateAgent.mockResolvedValue(undefined);
    renderSection(undefined);
    fireEvent.click(screen.getByText('Add label'));
    const name = document.querySelector('input[aria-label="Label name"]') as HTMLInputElement;
    fireEvent.input(name, { target: { value: 'team' } });
    fireEvent.input(valueInputs()[0]!, { target: { value: 'data' } });
    fireEvent.click(saveButton());
    await waitFor(() =>
      expect(mockUpdateAgent).toHaveBeenCalledWith('labelled', { labels: { team: 'data' } }),
    );
    await waitFor(() => expect(saveButton().disabled).toBe(true));
  });

  it("moves the page's tool when a tool label gave the key one (S9-D6)", async () => {
    setAgentPlatform(null, null);
    mockUpdateAgent.mockResolvedValue({
      labels: { tool: 'codex' },
      agent_platform: 'codex',
      agent_category: 'coding',
    });
    renderSection({ tool: 'openclaw' });
    const value = valueInputs()[0]!;
    fireEvent.input(value, { target: { value: 'codex' } });
    fireEvent.click(saveButton());
    await waitFor(() => expect(agentPlatform()).toBe('codex'));
    expect(agentCategory()).toBe('coding');
    expect(mockUpdateAgent).toHaveBeenCalledWith('labelled', { labels: { tool: 'codex' } });
  });

  it('keeps the form when the save fails', async () => {
    mockUpdateAgent.mockRejectedValue(new Error('nope'));
    const { onSaved } = renderSection({ project: 'weflayr' });
    fireEvent.input(valueInputs()[0]!, { target: { value: 'other' } });
    fireEvent.click(saveButton());
    await waitFor(() => expect(mockUpdateAgent).toHaveBeenCalled());
    await waitFor(() => expect(saveButton().disabled).toBe(false));
    expect(onSaved).not.toHaveBeenCalled();
  });

  it('keeps Save disabled while a row is invalid', () => {
    renderSection({ project: 'weflayr' });
    fireEvent.input(valueInputs()[0]!, { target: { value: 'a,b' } });
    expect(saveButton().disabled).toBe(true);
    fireEvent.click(saveButton());
    expect(mockUpdateAgent).not.toHaveBeenCalled();
  });

  it('starts over from the saved labels of another key', async () => {
    mockUpdateAgent.mockResolvedValue({ labels: { project: 'x' } });
    const { setAgentName } = renderSection({ project: 'weflayr' });
    fireEvent.input(valueInputs()[0]!, { target: { value: 'x' } });
    fireEvent.click(saveButton());
    await waitFor(() => expect(mockUpdateAgent).toHaveBeenCalled());
    setAgentName('other-key');
    // The editor remounts on the other key from its own labels.
    expect(valueInputs().map((i) => i.value)).toEqual(['weflayr']);
    expect(saveButton().disabled).toBe(true);
  });
});
