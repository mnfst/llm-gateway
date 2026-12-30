import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@solidjs/testing-library';
import { createConditionNode, type WorkflowConditionNode } from 'manifest-shared';
import WorkflowConditionForm, {
  sanitizeConditionKey,
} from '../../../src/components/workflow/WorkflowConditionForm';

const onChange = vi.fn();
const mount = (node: Partial<WorkflowConditionNode> = {}) =>
  render(() => (
    <WorkflowConditionForm node={{ ...createConditionNode('if'), ...node }} onChange={onChange} />
  ));
const keyField = (label: string) => screen.getByLabelText(label) as HTMLInputElement;
const hint = () => document.querySelector('#wf-condition-key')!.parentElement!.textContent;

beforeEach(() => vi.clearAllMocks());

describe('sanitizeConditionKey', () => {
  it('keeps what a metadata key, a header name or a tag name may contain', () => {
    expect(sanitizeConditionKey('My_Key.1', 'metadata')).toBe('my_key1');
    expect(sanitizeConditionKey('X_Plan-A', 'header')).toBe('xplan-a');
    expect(sanitizeConditionKey('Team_A-1', 'tag')).toBe('team_a-1');
    expect(sanitizeConditionKey('a'.repeat(80), 'metadata')).toHaveLength(32);
    expect(sanitizeConditionKey('a'.repeat(80), 'header')).toHaveLength(64);
    expect(sanitizeConditionKey('a'.repeat(80), 'tag')).toHaveLength(40);
  });

  // Good test: the API refuses a tag name that starts with "-" or "_"; the field never holds one.
  it('drops what a tag name cannot start with', () => {
    expect(sanitizeConditionKey('_-team', 'tag')).toBe('team');
    expect(sanitizeConditionKey('_team', 'metadata')).toBe('_team');
  });
});

describe('WorkflowConditionForm', () => {
  it('offers the three places a condition reads from', () => {
    mount();
    const sources = screen.getByRole('radiogroup', { name: 'Look at' });
    expect([...sources.querySelectorAll('button')].map((option) => option.textContent)).toEqual([
      'Metadata',
      'Header',
      'Key tag',
    ]);
    expect(screen.getByRole('radio', { name: 'Metadata' }).getAttribute('aria-checked')).toBe(
      'true',
    );
  });

  it.each([
    ['metadata', 'Metadata key', 'private', 'Read from metadata.private in the request body'],
    ['header', 'Header name', 'x-plan', 'Read from the x-plan header of the request.'],
    ['tag', 'Tag name', 'team', 'Read from the team tag of this key. A request cannot change it.'],
  ] as const)('names the key of a condition on a %s', (source, label, example, text) => {
    mount({ source });
    expect(keyField(label).placeholder).toBe(example);
    expect(hint()).toContain(text);
  });

  it('spells the hint out with the key being typed', () => {
    mount({ source: 'tag', key: 'plan' });
    expect(hint()).toContain('Read from the plan tag of this key.');
  });

  it('cleans the key as it is typed, by the rules of its source', () => {
    mount({ source: 'tag' });
    fireEvent.input(keyField('Tag name'), { target: { value: '-My Team' } });
    expect(onChange).toHaveBeenCalledExactlyOnceWith({ key: 'myteam' });
  });

  // Good test: a key typed for one source is cleaned again when the source changes.
  it('cleans the key again when the source changes', () => {
    mount({ key: '_my_key' });
    fireEvent.click(screen.getByRole('radio', { name: 'Key tag' }));
    expect(onChange).toHaveBeenLastCalledWith({ source: 'tag', key: 'my_key' });
    fireEvent.click(screen.getByRole('radio', { name: 'Header' }));
    expect(onChange).toHaveBeenLastCalledWith({ source: 'header', key: 'mykey' });
  });

  it('asks for a value unless the condition only checks that the key is set', () => {
    mount();
    fireEvent.input(screen.getByLabelText('Value'), { target: { value: 'Yes' } });
    expect(onChange).toHaveBeenLastCalledWith({ value: 'Yes' });
    fireEvent.click(screen.getByRole('radio', { name: 'Is set' }));
    expect(onChange).toHaveBeenLastCalledWith({ operator: 'exists' });
  });

  it('shows no value for a condition that only checks that the key is set', () => {
    mount({ operator: 'exists' });
    expect(screen.queryByLabelText('Value')).toBeNull();
  });
});
