import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, fireEvent, waitFor } from '@solidjs/testing-library';

const mockGetTags = vi.fn();
vi.mock('../../src/services/api.js', () => ({
  getTags: (...args: unknown[]) => mockGetTags(...args),
}));

import TagEditor, {
  tagRowErrors,
  tagRowsState,
  toTagName,
  type TagEditorState,
} from '../../src/components/TagEditor';

const nameInputs = (container: HTMLElement) =>
  Array.from(container.querySelectorAll('input[aria-label^="Tag name"]')) as HTMLInputElement[];
const valueInputs = (container: HTMLElement) =>
  Array.from(container.querySelectorAll('input[aria-label^="Tag value"]')) as HTMLInputElement[];
const optionTags = (container: HTMLElement) =>
  Array.from(container.querySelectorAll('.header-combo__option-label')).map((el) => el.textContent);

const renderEditor = (props: Partial<Parameters<typeof TagEditor>[0]> = {}) => {
  const states: TagEditorState[] = [];
  const result = render(() => <TagEditor onChange={(s) => states.push(s)} {...props} />);
  const last = () => states[states.length - 1]!;
  const addButton = () => result.getByText('Add tag') as HTMLButtonElement;
  return { ...result, states, last, addButton };
};

describe('tagRowErrors / tagRowsState', () => {
  it('ignores a blank row and keeps a fully blank editor valid', () => {
    expect(tagRowErrors([{ name: '', value: ' ' }])).toEqual([{ name: null, value: null }]);
    expect(tagRowsState([{ name: '', value: '' }])).toEqual({ tags: {}, valid: true });
  });

  it('flags a missing side only once it was touched, but never saves it', () => {
    expect(tagRowErrors([{ name: 'project', value: '' }])).toEqual([{ name: null, value: null }]);
    expect(tagRowsState([{ name: 'project', value: '' }]).valid).toBe(false);
    expect(tagRowErrors([{ name: 'project', value: '', valueTouched: true }])[0]!.value).toBe(
      'Add a value, or remove this tag.',
    );
    expect(tagRowErrors([{ name: '', value: 'x', nameTouched: true }])[0]!.name).toBe(
      'Add a name, or remove this tag.',
    );
    expect(tagRowErrors([{ name: '', value: 'x' }])[0]!.name).toBeNull();
  });

  it('uses the shared validators and catches a name used twice', () => {
    const errors = tagRowErrors([
      { name: 'my project', value: 'x' },
      { name: 'team', value: 'a,b' },
      { name: 'team', value: 'c' },
    ]);
    expect(errors[0]!.name).toBe('The tag name "my project" contains a space.');
    expect(errors[1]!.value).toBe('The value of "team" contains a comma.');
    expect(errors[2]!.name).toBe('The name "team" is used twice.');
  });

  it('builds trimmed tags from complete rows', () => {
    expect(
      tagRowsState([
        { name: 'project', value: ' weflayr ' },
        { name: 'client', value: 'Acme Corp' },
      ]),
    ).toEqual({ tags: { project: 'weflayr', client: 'Acme Corp' }, valid: true });
  });

  it('stores a value in its one spelling: NFC, spaces folded', () => {
    expect(
      tagRowsState([
        { name: 'city', value: 'Zu\u0308rich' },
        { name: 'client', value: 'Acme\u00a0Corp' },
      ]),
    ).toEqual({ tags: { city: 'Z\u00fcrich', client: 'Acme Corp' }, valid: true });
  });

  it('flags a value of spaces only as empty once touched', () => {
    const [errors] = tagRowErrors([{ name: 'team', value: '\u00a0', valueTouched: true }]);
    expect(errors!.value).toBe('Add a value, or remove this tag.');
  });

  it('lowercases names', () => {
    expect(toTagName('PrOject')).toBe('project');
  });
});

describe('TagEditor', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetTags.mockResolvedValue([
      { name: 'team', values: [{ value: 'growth', key_count: 1, last_seen_at: null }] },
      { name: 'env', values: [{ value: 'prod', key_count: 0, last_seen_at: null }] },
    ]);
  });

  it('starts with no tag for a new key and reports an empty valid state', () => {
    const { container, last } = renderEditor();
    expect(nameInputs(container)).toHaveLength(0);
    expect(last()).toEqual({ tags: {}, valid: true });
  });

  it('starts from the initial tags', () => {
    const { container, last } = renderEditor({ initial: { project: 'weflayr', team: 'growth' } });
    expect(nameInputs(container).map((i) => i.value)).toEqual(['project', 'team']);
    expect(valueInputs(container).map((i) => i.value)).toEqual(['weflayr', 'growth']);
    expect(last()).toEqual({ tags: { project: 'weflayr', team: 'growth' }, valid: true });
  });

  it('shows "name" and "value" placeholders, or the examples it is given', () => {
    const plain = renderEditor({ initial: { project: 'weflayr' } });
    expect(nameInputs(plain.container)[0]!.placeholder).toBe('name');
    expect(valueInputs(plain.container)[0]!.placeholder).toBe('value');
    const custom = renderEditor({
      initial: { project: 'weflayr' },
      namePlaceholder: 'e.g. project',
      valuePlaceholder: 'e.g. website',
    });
    expect(nameInputs(custom.container)[0]!.placeholder).toBe('e.g. project');
    expect(valueInputs(custom.container)[0]!.placeholder).toBe('e.g. website');
  });

  it('names each field by its row, so a screen reader tells the rows apart', () => {
    const { container } = renderEditor({ initial: { project: 'weflayr', team: 'growth' } });
    expect(nameInputs(container).map((i) => i.getAttribute('aria-label'))).toEqual([
      'Tag name 1',
      'Tag name 2',
    ]);
    expect(valueInputs(container).map((i) => i.getAttribute('aria-label'))).toEqual([
      'Tag value 1',
      'Tag value 2',
    ]);
  });

  it('turns the name lowercase as the user types, and keeps the value as typed', () => {
    const { container, addButton, last } = renderEditor();
    fireEvent.click(addButton());
    const name = nameInputs(container)[0]!;
    fireEvent.input(name, { target: { value: 'Project' } });
    expect(name.value).toBe('project');
    fireEvent.input(valueInputs(container)[0]!, { target: { value: 'Acme Corp' } });
    expect(last()).toEqual({ tags: { project: 'Acme Corp' }, valid: true });
  });

  it('suggests user, project, client and team first, then the names in use, once each', async () => {
    const { container, addButton } = renderEditor();
    fireEvent.click(addButton());
    await waitFor(() => expect(mockGetTags).toHaveBeenCalled());
    const name = nameInputs(container)[0]!;
    fireEvent.focus(name);
    await waitFor(() =>
      expect(optionTags(container)).toEqual(['user', 'project', 'client', 'team', 'env']),
    );
  });

  it('does not suggest a name another row already uses', async () => {
    mockGetTags.mockResolvedValue([
      { name: 'team', values: [] },
      { name: 'tool', values: [{ value: 'openclaw', key_count: 1, last_seen_at: null }] },
      { name: 'env', values: [] },
    ]);
    const { container, addButton } = renderEditor({ initial: { project: 'website' } });
    await waitFor(() => expect(mockGetTags).toHaveBeenCalled());
    fireEvent.click(addButton());
    const second = nameInputs(container)[1]!;
    fireEvent.focus(second);
    // "project" is taken by the first row; "tool" is an ordinary tag name now.
    await waitFor(() =>
      expect(optionTags(container)).toEqual(['user', 'client', 'team', 'tool', 'env']),
    );
  });

  it('suggests the values already used for the name', async () => {
    const { container } = renderEditor({ initial: { team: 'x' } });
    await waitFor(() => expect(mockGetTags).toHaveBeenCalled());
    const value = valueInputs(container)[0]!;
    fireEvent.input(value, { target: { value: '' } });
    fireEvent.focus(value);
    await waitFor(() => expect(optionTags(container)).toEqual(['growth']));
  });

  it('keeps the suggested names when the lookup fails', async () => {
    mockGetTags.mockRejectedValue(new Error('down'));
    const { container, addButton } = renderEditor();
    fireEvent.click(addButton());
    const name = nameInputs(container)[0]!;
    fireEvent.focus(name);
    await waitFor(() =>
      expect(optionTags(container)).toEqual(['user', 'project', 'client', 'team']),
    );
  });

  it('shows an error under the row and reports invalid tags', () => {
    const { container, addButton, last } = renderEditor();
    fireEvent.click(addButton());
    fireEvent.input(nameInputs(container)[0]!, { target: { value: 'my project' } });
    fireEvent.input(valueInputs(container)[0]!, { target: { value: 'x' } });
    expect(container.textContent).toContain('The tag name "my project" contains a space.');
    expect(last().valid).toBe(false);
    fireEvent.input(nameInputs(container)[0]!, { target: { value: 'project' } });
    fireEvent.input(valueInputs(container)[0]!, { target: { value: 'a'.repeat(101) } });
    expect(container.textContent).toContain(
      'The value of "project" is longer than 100 characters.',
    );
    expect(last().valid).toBe(false);
  });

  it.each(['constructor', 'prototype', '__proto__'])(
    'refuses the reserved name %s with the shared sentence (LEAD-D9)',
    (reserved) => {
      const { container, addButton, last } = renderEditor();
      fireEvent.click(addButton());
      fireEvent.input(nameInputs(container)[0]!, { target: { value: reserved } });
      fireEvent.input(valueInputs(container)[0]!, { target: { value: 'x' } });
      expect(container.textContent).toContain(`The tag name "${reserved}" is reserved.`);
      expect(last().valid).toBe(false);
      expect(Object.keys(last().tags)).toEqual([]);
      expect(Object.getPrototypeOf(last().tags)).toBe(Object.prototype);
    },
  );

  it('shows a missing value once the user leaves the field', () => {
    const { container, addButton } = renderEditor();
    fireEvent.click(addButton());
    fireEvent.input(nameInputs(container)[0]!, { target: { value: 'project' } });
    expect(container.textContent).not.toContain('Add a value');
    fireEvent.blur(valueInputs(container)[0]!);
    expect(container.textContent).toContain('Add a value, or remove this tag.');
    fireEvent.blur(nameInputs(container)[0]!);
  });

  it('disables Add tag at 100 tags with the limit sentence', () => {
    const initial = Object.fromEntries(Array.from({ length: 99 }, (_, i) => [`n${i}`, 'v']));
    const { container, addButton } = renderEditor({ initial });
    expect(addButton().disabled).toBe(false);
    expect(container.textContent).not.toContain('A key holds 100 tags at most.');
    fireEvent.click(addButton());
    expect(nameInputs(container)).toHaveLength(100);
    expect(addButton().disabled).toBe(true);
    expect(container.textContent).toContain('A key holds 100 tags at most.');
    fireEvent.click(addButton());
    expect(nameInputs(container)).toHaveLength(100);
  });

  it('removes a row', () => {
    const { container, getByLabelText, last } = renderEditor({
      initial: { project: 'weflayr', client: 'acme' },
    });
    fireEvent.click(getByLabelText('Remove tag client'));
    expect(nameInputs(container).map((i) => i.value)).toEqual(['project']);
    expect(last()).toEqual({ tags: { project: 'weflayr' }, valid: true });
  });

  it('names a blank row by its position in the remove button', () => {
    const { addButton, getByLabelText } = renderEditor();
    fireEvent.click(addButton());
    expect(getByLabelText('Remove tag 1')).toBeTruthy();
  });

  it('single mode shows one row and no add or remove button', () => {
    const { container, queryByText, queryByLabelText } = renderEditor({ single: true });
    expect(nameInputs(container)).toHaveLength(1);
    expect(queryByText('Add tag')).toBeNull();
    expect(queryByLabelText('Remove tag 1')).toBeNull();
  });

  it('single mode keeps given tags as they are', () => {
    const { container } = renderEditor({ single: true, initial: { team: 'a' } });
    expect(nameInputs(container).map((i) => i.value)).toEqual(['team']);
    // One row needs no number.
    expect(nameInputs(container)[0]!.getAttribute('aria-label')).toBe('Tag name');
    expect(valueInputs(container)[0]!.getAttribute('aria-label')).toBe('Tag value');
  });
});
