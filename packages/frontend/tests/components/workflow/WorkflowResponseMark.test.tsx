import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@solidjs/testing-library';
import {
  WORKFLOW_PRIVATE_KEY,
  WORKFLOW_PRIVATE_VALUE,
  createInferenceNode,
  workflowMetadataHeader,
} from 'manifest-shared';
import { ResponseMark } from '../../../src/components/workflow/WorkflowResponseMark';

const onChange = vi.fn();
const mount = (metadata: Record<string, string> = {}) =>
  render(() => (
    <ResponseMark node={{ ...createInferenceNode('m', null), metadata }} onChange={onChange} />
  ));
const toggle = () => screen.getByRole('switch', { name: 'Keep the conversation on this model' });
const key = () => screen.getByLabelText('Metadata key') as HTMLInputElement;
const value = () => screen.getByLabelText('Metadata value') as HTMLInputElement;

beforeEach(() => vi.clearAllMocks());

describe('ResponseMark', () => {
  it('is off for a model that adds nothing to its answers, and says what it would do', () => {
    mount();
    expect(toggle().getAttribute('aria-checked')).toBe('false');
    expect(screen.queryByLabelText('Metadata key')).toBeNull();
    expect(screen.getByText(/Adds metadata to every answer of this model/)).toBeDefined();
    fireEvent.click(toggle());
    expect(onChange).toHaveBeenCalledExactlyOnceWith({
      metadata: { [WORKFLOW_PRIVATE_KEY]: WORKFLOW_PRIVATE_VALUE },
    });
  });

  it('shows the metadata of the model, where the caller finds it, and switches off', () => {
    mount({ team: 'legal' });
    expect(toggle().getAttribute('aria-checked')).toBe('true');
    expect(toggle().className).toContain('settings-switch--on');
    expect(key().value).toBe('team');
    expect(value().value).toBe('legal');
    const hint = document.querySelector('.wf-field__hint')!.textContent!;
    expect(hint).toContain('metadata.team');
    expect(hint).toContain(workflowMetadataHeader('team'));
    expect(hint).toContain('an If step that reads this metadata');
    fireEvent.click(toggle());
    expect(onChange).toHaveBeenCalledExactlyOnceWith({ metadata: {} });
  });

  it('keeps a key to lower-case letters, digits, dashes and underscores', () => {
    mount({ team: 'legal' });
    fireEvent.change(key(), { target: { value: 'My Team_1!' } });
    expect(onChange).toHaveBeenCalledExactlyOnceWith({ metadata: { myteam_1: 'legal' } });
  });

  it('keeps a value to plain characters, without the spaces around it', () => {
    mount({ team: 'legal' });
    fireEvent.change(value(), { target: { value: '  légal team  ' } });
    expect(onChange).toHaveBeenCalledExactlyOnceWith({ metadata: { team: 'lgal team' } });
  });

  it('puts back what a field held when it is emptied', () => {
    mount({ team: 'legal' });
    fireEvent.change(key(), { target: { value: '!!' } });
    expect(key().value).toBe('team');
    fireEvent.change(value(), { target: { value: '   ' } });
    expect(value().value).toBe('legal');
    expect(onChange).not.toHaveBeenCalled();
  });
});
