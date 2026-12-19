import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@solidjs/testing-library';
import { createSignal } from 'solid-js';

const mockUpdateAgent = vi.fn();
const mockGetTags = vi.fn();
vi.mock('../../src/services/api.js', () => ({
  updateAgent: (...args: unknown[]) => mockUpdateAgent(...args),
  getTags: (...args: unknown[]) => mockGetTags(...args),
}));

const mockToastSuccess = vi.fn();
vi.mock('../../src/services/toast-store.js', () => ({
  toast: { success: (...args: unknown[]) => mockToastSuccess(...args), error: vi.fn() },
}));

// The platform row has its own tests (PlatformTagRow.test.tsx). The stub shows
// what the section hands it.
vi.mock('../../src/components/PlatformTagRow.jsx', () => ({
  default: (props: any) => (
    <div
      data-testid="platform-row"
      data-agent={props.agentName}
      data-platform={props.platform ?? ''}
      data-disabled={String(!!props.disabled)}
    >
      <button data-testid="platform-saved" onClick={() => props.onSaved('nanobot')} />
    </div>
  ),
}));

import SettingsTagsSection, { sameTags } from '../../src/pages/SettingsTagsSection';

const valueInputs = () =>
  Array.from(document.querySelectorAll('input[aria-label^="Tag value"]')) as HTMLInputElement[];
const saveButton = () => screen.getByText('Save tags').closest('button') as HTMLButtonElement;

describe('sameTags', () => {
  it('compares pairs whatever their order', () => {
    expect(sameTags({ a: '1', b: '2' }, { b: '2', a: '1' })).toBe(true);
    expect(sameTags({ a: '1' }, { a: '2' })).toBe(false);
    expect(sameTags({ a: '1' }, { a: '1', b: '2' })).toBe(false);
    expect(sameTags({ a: '1' }, { b: '1' })).toBe(false);
  });
});

describe('SettingsTagsSection', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetTags.mockResolvedValue([]);
  });

  const renderSection = (initial: Record<string, string> | undefined, loaded = true) => {
    const [agentName, setAgentName] = createSignal('tagged');
    const [isLoaded, setLoaded] = createSignal(loaded);
    const [tags, setTags] = createSignal(initial);
    const onSaved = vi.fn();
    const result = render(() => (
      <SettingsTagsSection agentName={agentName} tags={tags} loaded={isLoaded} onSaved={onSaved} />
    ));
    return { ...result, onSaved, setAgentName, setLoaded, setTags };
  };

  it('shows a placeholder until the key is loaded, then the key tags', () => {
    const { container, setLoaded } = renderSection({ project: 'weflayr' }, false);
    expect(container.querySelector('.skeleton')).not.toBeNull();
    setLoaded(true);
    expect(valueInputs().map((i) => i.value)).toEqual(['weflayr']);
  });

  it("shows the key's platform as the first row, above the tags", () => {
    const onPlatformSaved = vi.fn();
    const { container } = render(() => (
      <SettingsTagsSection
        agentName={() => 'tagged'}
        tags={() => ({ project: 'weflayr' })}
        loaded={() => true}
        onSaved={vi.fn()}
        platform={() => 'openclaw'}
        onPlatformSaved={onPlatformSaved}
      />
    ));
    const row = screen.getByTestId('platform-row');
    expect(row.getAttribute('data-agent')).toBe('tagged');
    expect(row.getAttribute('data-platform')).toBe('openclaw');
    expect(row.getAttribute('data-disabled')).toBe('false');
    expect(
      row.compareDocumentPosition(container.querySelector('input[aria-label^="Tag value"]')!),
    ).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    fireEvent.click(screen.getByTestId('platform-saved'));
    expect(onPlatformSaved).toHaveBeenCalledWith('nanobot');
  });

  it('shows the platform row of a key with no platform, and needs no save handler', () => {
    renderSection({});
    expect(screen.getByTestId('platform-row').getAttribute('data-platform')).toBe('');
    fireEvent.click(screen.getByTestId('platform-saved'));
  });

  it('links each saved tag to its tag page', () => {
    renderSection({ project: 'weflayr', client: 'Acme Corp' });
    const pages = screen.getByTestId('settings-tag-pages');
    expect(Array.from(pages.querySelectorAll('a.tag-chip'), (a) => a.getAttribute('href'))).toEqual(
      ['/tags/client/Acme%20Corp', '/tags/project/weflayr'],
    );
  });

  it('shows no tag links for a key without tags', () => {
    renderSection({});
    expect(screen.queryByTestId('settings-tag-pages')).toBeNull();
  });

  it('keeps Save disabled while nothing changed', () => {
    renderSection({ project: 'weflayr', client: 'acme' });
    expect(saveButton().disabled).toBe(true);
  });

  it('saves the edited tags and reloads the key', async () => {
    mockUpdateAgent.mockResolvedValue({ tags: { project: 'manifest' } });
    const { onSaved } = renderSection({ project: 'weflayr', client: 'acme' });
    fireEvent.click(screen.getByLabelText('Remove tag client'));
    fireEvent.input(valueInputs()[0]!, { target: { value: 'manifest' } });
    expect(saveButton().disabled).toBe(false);
    fireEvent.click(saveButton());
    await waitFor(() =>
      expect(mockUpdateAgent).toHaveBeenCalledWith('tagged', { tags: { project: 'manifest' } }),
    );
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(mockToastSuccess).toHaveBeenCalledWith('Tags saved');
    // The saved tags are the new baseline: nothing left to save.
    await waitFor(() => expect(saveButton().disabled).toBe(true));
  });

  it('tells the page whether it holds unsaved edits', async () => {
    mockUpdateAgent.mockResolvedValue({ tags: { project: 'manifest' } });
    const onDirtyChange = vi.fn();
    render(() => (
      <SettingsTagsSection
        agentName={() => 'tagged'}
        tags={() => ({ project: 'weflayr' })}
        loaded={() => true}
        onSaved={vi.fn()}
        onDirtyChange={onDirtyChange}
      />
    ));
    expect(onDirtyChange).toHaveBeenLastCalledWith(false);
    fireEvent.input(valueInputs()[0]!, { target: { value: 'manifest' } });
    expect(onDirtyChange).toHaveBeenLastCalledWith(true);
    fireEvent.click(saveButton());
    await waitFor(() => expect(onDirtyChange).toHaveBeenLastCalledWith(false));
  });

  it('counts a row that is not complete yet as unsaved, and lets it be discarded', () => {
    const onDirtyChange = vi.fn();
    render(() => (
      <SettingsTagsSection
        agentName={() => 'tagged'}
        tags={() => ({ project: 'weflayr' })}
        loaded={() => true}
        onSaved={vi.fn()}
        onDirtyChange={onDirtyChange}
      />
    ));
    fireEvent.click(screen.getByText('Add tag'));
    const names = document.querySelectorAll<HTMLInputElement>('input[aria-label^="Tag name"]');
    fireEvent.input(names[names.length - 1]!, { target: { value: 'team' } });
    expect(onDirtyChange).toHaveBeenLastCalledWith(true);
    expect(saveButton().disabled).toBe(true);
    fireEvent.click(screen.getByText('Discard changes'));
    expect(onDirtyChange).toHaveBeenLastCalledWith(false);
    expect(valueInputs().map((i) => i.value)).toEqual(['weflayr']);
  });

  it('reports no unsaved edits while the key is not loaded', () => {
    const onDirtyChange = vi.fn();
    const [loaded, setLoaded] = createSignal(true);
    render(() => (
      <SettingsTagsSection
        agentName={() => 'tagged'}
        tags={() => ({ project: 'weflayr' })}
        loaded={loaded}
        onSaved={vi.fn()}
        onDirtyChange={onDirtyChange}
      />
    ));
    fireEvent.input(valueInputs()[0]!, { target: { value: 'manifest' } });
    expect(onDirtyChange).toHaveBeenLastCalledWith(true);
    setLoaded(false);
    expect(onDirtyChange).toHaveBeenLastCalledWith(false);
    expect(screen.queryByText('Discard changes')).toBeNull();
  });

  it('discards unsaved edits back to the saved tags', () => {
    renderSection({ project: 'weflayr' });
    expect(screen.queryByText('Discard changes')).toBeNull();
    fireEvent.input(valueInputs()[0]!, { target: { value: 'manifest' } });
    fireEvent.click(screen.getByText('Discard changes'));
    expect(valueInputs().map((i) => i.value)).toEqual(['weflayr']);
    expect(saveButton().disabled).toBe(true);
    expect(screen.queryByText('Discard changes')).toBeNull();
  });

  it('falls back to the sent tags when the answer carries none', async () => {
    mockUpdateAgent.mockResolvedValue(undefined);
    renderSection(undefined);
    fireEvent.click(screen.getByText('Add tag'));
    const name = document.querySelector('input[aria-label^="Tag name"]') as HTMLInputElement;
    fireEvent.input(name, { target: { value: 'team' } });
    fireEvent.input(valueInputs()[0]!, { target: { value: 'data' } });
    fireEvent.click(saveButton());
    await waitFor(() =>
      expect(mockUpdateAgent).toHaveBeenCalledWith('tagged', { tags: { team: 'data' } }),
    );
    await waitFor(() => expect(saveButton().disabled).toBe(true));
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

  it('ignores a late save answer once another key is on screen', async () => {
    let answer: (value: unknown) => void = () => {};
    mockUpdateAgent.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    const { setAgentName } = renderSection({ project: 'weflayr' });
    fireEvent.input(valueInputs()[0]!, { target: { value: 'x' } });
    fireEvent.click(saveButton());
    await waitFor(() => expect(mockUpdateAgent).toHaveBeenCalledWith('tagged', expect.anything()));
    setAgentName('other-key');
    answer({ tags: { project: 'x' } });
    await waitFor(() => expect(mockToastSuccess).toHaveBeenCalledWith('Tags saved'));
    // The other key's baseline stays its own tags, so its form is unchanged.
    expect(valueInputs().map((i) => i.value)).toEqual(['weflayr']);
    expect(saveButton().disabled).toBe(true);
  });

  it('starts over from the saved tags of another key', async () => {
    mockUpdateAgent.mockResolvedValue({ tags: { project: 'x' } });
    const { setAgentName } = renderSection({ project: 'weflayr' });
    fireEvent.input(valueInputs()[0]!, { target: { value: 'x' } });
    fireEvent.click(saveButton());
    await waitFor(() => expect(mockUpdateAgent).toHaveBeenCalled());
    setAgentName('other-key');
    // The editor remounts on the other key from its own tags.
    expect(valueInputs().map((i) => i.value)).toEqual(['weflayr']);
    expect(saveButton().disabled).toBe(true);
  });

  it('starts again from tags changed elsewhere when nothing is unsaved', () => {
    const { setTags } = renderSection({ project: 'weflayr' });
    setTags({ project: 'manifest', team: 'data' });
    expect(valueInputs().map((i) => i.value)).toEqual(['manifest', 'data']);
    expect(saveButton().disabled).toBe(true);
    expect(screen.getByTestId('settings-tag-pages').textContent).toContain('manifest');
  });

  it('keeps unsaved edits when the tags change elsewhere', () => {
    const { setTags } = renderSection({ project: 'weflayr' });
    fireEvent.input(valueInputs()[0]!, { target: { value: 'mine' } });
    setTags({ project: 'theirs' });
    expect(valueInputs().map((i) => i.value)).toEqual(['mine']);
    // The links show what the key carries now; Save would replace it with the edits.
    expect(screen.getByTestId('settings-tag-pages').textContent).toContain('theirs');
    expect(saveButton().disabled).toBe(false);
  });

  it('keeps a row that is not complete yet when the tags change elsewhere', () => {
    const { setTags } = renderSection({ project: 'weflayr' });
    fireEvent.click(screen.getByText('Add tag'));
    const names = document.querySelectorAll<HTMLInputElement>('input[aria-label^="Tag name"]');
    fireEvent.input(names[names.length - 1]!, { target: { value: 'team' } });
    setTags({ project: 'theirs' });
    const after = document.querySelectorAll<HTMLInputElement>('input[aria-label^="Tag name"]');
    expect([...after].map((i) => i.value)).toEqual(['project', 'team']);
  });

  it('keeps Save disabled while another key loads', () => {
    const { setLoaded } = renderSection({ project: 'weflayr' });
    fireEvent.input(valueInputs()[0]!, { target: { value: 'edit' } });
    setLoaded(false);
    expect(saveButton().disabled).toBe(true);
    fireEvent.click(saveButton());
    expect(mockUpdateAgent).not.toHaveBeenCalled();
  });
});
