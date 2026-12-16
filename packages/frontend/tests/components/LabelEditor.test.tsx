import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, fireEvent, waitFor } from '@solidjs/testing-library';

const mockGetLabels = vi.fn();
vi.mock('../../src/services/api.js', () => ({
  getLabels: (...args: unknown[]) => mockGetLabels(...args),
}));

import LabelEditor, {
  labelRowErrors,
  labelRowsState,
  toLabelName,
  type LabelEditorState,
} from '../../src/components/LabelEditor';

const nameInputs = (container: HTMLElement) =>
  Array.from(container.querySelectorAll('input[aria-label="Label name"]')) as HTMLInputElement[];
const valueInputs = (container: HTMLElement) =>
  Array.from(container.querySelectorAll('input[aria-label="Label value"]')) as HTMLInputElement[];
const optionLabels = (container: HTMLElement) =>
  Array.from(container.querySelectorAll('.header-combo__option-label')).map((el) => el.textContent);

const renderEditor = (props: Partial<Parameters<typeof LabelEditor>[0]> = {}) => {
  const states: LabelEditorState[] = [];
  const result = render(() => <LabelEditor onChange={(s) => states.push(s)} {...props} />);
  const last = () => states[states.length - 1]!;
  const addButton = () => result.getByText('Add label') as HTMLButtonElement;
  return { ...result, states, last, addButton };
};

describe('labelRowErrors / labelRowsState', () => {
  it('ignores a blank row and keeps a fully blank editor valid', () => {
    expect(labelRowErrors([{ name: '', value: ' ' }])).toEqual([{ name: null, value: null }]);
    expect(labelRowsState([{ name: '', value: '' }])).toEqual({ labels: {}, valid: true });
  });

  it('flags a missing side only once it was touched, but never saves it', () => {
    expect(labelRowErrors([{ name: 'project', value: '' }])).toEqual([{ name: null, value: null }]);
    expect(labelRowsState([{ name: 'project', value: '' }]).valid).toBe(false);
    expect(labelRowErrors([{ name: 'project', value: '', valueTouched: true }])[0]!.value).toBe(
      'Add a value, or remove this label.',
    );
    expect(labelRowErrors([{ name: '', value: 'x', nameTouched: true }])[0]!.name).toBe(
      'Add a name, or remove this label.',
    );
    expect(labelRowErrors([{ name: '', value: 'x' }])[0]!.name).toBeNull();
  });

  it('uses the shared validators and catches a name used twice', () => {
    const errors = labelRowErrors([
      { name: 'my project', value: 'x' },
      { name: 'team', value: 'a,b' },
      { name: 'team', value: 'c' },
    ]);
    expect(errors[0]!.name).toBe('The label name "my project" contains a space.');
    expect(errors[1]!.value).toBe('The value of "team" contains a comma.');
    expect(errors[2]!.name).toBe('The name "team" is used twice.');
  });

  it('builds trimmed labels from complete rows', () => {
    expect(
      labelRowsState([
        { name: 'project', value: ' weflayr ' },
        { name: 'client', value: 'Acme Corp' },
      ]),
    ).toEqual({ labels: { project: 'weflayr', client: 'Acme Corp' }, valid: true });
  });

  it('lowercases names', () => {
    expect(toLabelName('PrOject')).toBe('project');
  });
});

describe('LabelEditor', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetLabels.mockResolvedValue([
      { name: 'team', values: [{ value: 'growth', key_count: 1, last_seen_at: null }] },
      { name: 'env', values: [{ value: 'prod', key_count: 0, last_seen_at: null }] },
    ]);
  });

  it('starts with no label for a new key and reports an empty valid state', () => {
    const { container, last } = renderEditor();
    expect(nameInputs(container)).toHaveLength(0);
    expect(last()).toEqual({ labels: {}, valid: true });
  });

  it('starts from the initial labels', () => {
    const { container, last } = renderEditor({ initial: { project: 'weflayr', team: 'growth' } });
    expect(nameInputs(container).map((i) => i.value)).toEqual(['project', 'team']);
    expect(valueInputs(container).map((i) => i.value)).toEqual(['weflayr', 'growth']);
    expect(last()).toEqual({ labels: { project: 'weflayr', team: 'growth' }, valid: true });
  });

  it('turns the name lowercase as the user types, and keeps the value as typed', () => {
    const { container, addButton, last } = renderEditor();
    fireEvent.click(addButton());
    const name = nameInputs(container)[0]!;
    fireEvent.input(name, { target: { value: 'Project' } });
    expect(name.value).toBe('project');
    fireEvent.input(valueInputs(container)[0]!, { target: { value: 'Acme Corp' } });
    expect(last()).toEqual({ labels: { project: 'Acme Corp' }, valid: true });
  });

  it('suggests tool, user, project, client and team first, then the names in use, once each', async () => {
    const { container, addButton } = renderEditor();
    fireEvent.click(addButton());
    await waitFor(() => expect(mockGetLabels).toHaveBeenCalled());
    const name = nameInputs(container)[0]!;
    fireEvent.focus(name);
    await waitFor(() =>
      expect(optionLabels(container)).toEqual(['tool', 'user', 'project', 'client', 'team', 'env']),
    );
  });

  it('turns the value of a tool row into the tool list, and stores the platform id', async () => {
    const { container, addButton, last } = renderEditor();
    fireEvent.click(addButton());
    fireEvent.input(nameInputs(container)[0]!, { target: { value: 'tool' } });
    const value = valueInputs(container)[0]!;
    expect(value.getAttribute('role')).toBe('combobox');
    fireEvent.click(value);
    const claude = Array.from(container.querySelectorAll('[role="option"]')).find(
      (el) => el.textContent === 'Claude Code',
    )!;
    fireEvent.mouseDown(claude);
    expect(value.value).toBe('Claude Code');
    expect(last()).toEqual({ labels: { tool: 'claude-code' }, valid: true });
    fireEvent.blur(value);
    expect(last()).toEqual({ labels: { tool: 'claude-code' }, valid: true });
  });

  it('shows the error of a tool value under its field', () => {
    const { container, last } = renderEditor({ initial: { tool: 'codex' } });
    const value = valueInputs(container)[0]!;
    fireEvent.input(value, { target: { value: 'a,b' } });
    fireEvent.blur(value);
    expect(container.querySelector('.tool-combo [role="alert"]')!.textContent).toBe(
      'The value of "tool" contains a comma.',
    );
    expect(last().valid).toBe(false);
  });

  it('starts a tool row from its stored id, and goes back to plain values for other names', () => {
    const { container } = renderEditor({ initial: { tool: 'codex' } });
    expect(valueInputs(container)[0]!.value).toBe('Codex');
    fireEvent.input(nameInputs(container)[0]!, { target: { value: 'team' } });
    expect(valueInputs(container)[0]!.getAttribute('role')).toBeNull();
    expect(valueInputs(container)[0]!.value).toBe('codex');
  });

  it('suggests the values already used for the name', async () => {
    const { container } = renderEditor({ initial: { team: 'x' } });
    await waitFor(() => expect(mockGetLabels).toHaveBeenCalled());
    const value = valueInputs(container)[0]!;
    fireEvent.input(value, { target: { value: '' } });
    fireEvent.focus(value);
    await waitFor(() => expect(optionLabels(container)).toEqual(['growth']));
  });

  it('keeps the suggested names when the lookup fails', async () => {
    mockGetLabels.mockRejectedValue(new Error('down'));
    const { container, addButton } = renderEditor();
    fireEvent.click(addButton());
    const name = nameInputs(container)[0]!;
    fireEvent.focus(name);
    await waitFor(() =>
      expect(optionLabels(container)).toEqual(['tool', 'user', 'project', 'client', 'team']),
    );
  });

  it('shows an error under the row and reports invalid labels', () => {
    const { container, addButton, last } = renderEditor();
    fireEvent.click(addButton());
    fireEvent.input(nameInputs(container)[0]!, { target: { value: 'my project' } });
    fireEvent.input(valueInputs(container)[0]!, { target: { value: 'x' } });
    expect(container.textContent).toContain('The label name "my project" contains a space.');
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
      expect(container.textContent).toContain(`The label name "${reserved}" is reserved.`);
      expect(last().valid).toBe(false);
      expect(Object.keys(last().labels)).toEqual([]);
      expect(Object.getPrototypeOf(last().labels)).toBe(Object.prototype);
    },
  );

  it('shows a missing value once the user leaves the field', () => {
    const { container, addButton } = renderEditor();
    fireEvent.click(addButton());
    fireEvent.input(nameInputs(container)[0]!, { target: { value: 'project' } });
    expect(container.textContent).not.toContain('Add a value');
    fireEvent.blur(valueInputs(container)[0]!);
    expect(container.textContent).toContain('Add a value, or remove this label.');
    fireEvent.blur(nameInputs(container)[0]!);
  });

  it('disables Add label at 10 labels with the limit sentence', () => {
    const initial = Object.fromEntries(Array.from({ length: 9 }, (_, i) => [`n${i}`, 'v']));
    const { container, addButton } = renderEditor({ initial });
    expect(addButton().disabled).toBe(false);
    expect(container.textContent).not.toContain('A key holds 10 labels at most.');
    fireEvent.click(addButton());
    expect(nameInputs(container)).toHaveLength(10);
    expect(addButton().disabled).toBe(true);
    expect(container.textContent).toContain('A key holds 10 labels at most.');
    fireEvent.click(addButton());
    expect(nameInputs(container)).toHaveLength(10);
  });

  it('removes a row', () => {
    const { container, getByLabelText, last } = renderEditor({
      initial: { project: 'weflayr', client: 'acme' },
    });
    fireEvent.click(getByLabelText('Remove label client'));
    expect(nameInputs(container).map((i) => i.value)).toEqual(['project']);
    expect(last()).toEqual({ labels: { project: 'weflayr' }, valid: true });
  });

  it('names a blank row by its position in the remove button', () => {
    const { addButton, getByLabelText } = renderEditor();
    fireEvent.click(addButton());
    expect(getByLabelText('Remove label 1')).toBeTruthy();
  });

  it('single mode shows one row and no add or remove button', () => {
    const { container, queryByText, queryByLabelText } = renderEditor({ single: true });
    expect(nameInputs(container)).toHaveLength(1);
    expect(queryByText('Add label')).toBeNull();
    expect(queryByLabelText('Remove label 1')).toBeNull();
  });

  it('single mode keeps given labels as they are', () => {
    const { container } = renderEditor({ single: true, initial: { team: 'a' } });
    expect(nameInputs(container).map((i) => i.value)).toEqual(['team']);
  });
});
