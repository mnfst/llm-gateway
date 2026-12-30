import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@solidjs/testing-library';
import { createGuardNode, type WorkflowGuardNode } from 'manifest-shared';
import { GuardScope, ReadsField } from '../../../src/components/workflow/WorkflowScopeFields';

const onChange = vi.fn();
const mount = (over: Partial<WorkflowGuardNode> = {}) =>
  render(() => <GuardScope node={{ ...createGuardNode('g'), ...over }} onChange={onChange} />);
const radio = (name: string | RegExp) => screen.getByRole('radio', { name });

beforeEach(() => vi.clearAllMocks());

describe('ReadsField', () => {
  it('offers the whole conversation or the last message, and says what each reads', () => {
    render(() => (
      <ReadsField label="What the guardrail reads" value="latest" onChange={onChange} />
    ));
    expect(screen.getByRole('radiogroup', { name: 'What the guardrail reads' })).toBeDefined();
    expect(radio('The last message and what follows it').getAttribute('aria-checked')).toBe('true');
    expect(document.querySelector('.wf-field__hint')!.textContent).not.toBe('');
    fireEvent.click(radio('The whole conversation'));
    expect(onChange).toHaveBeenCalledExactlyOnceWith('conversation');
  });
});

describe('GuardScope', () => {
  it('lets a step that blocks choose how much of the request it reads', () => {
    mount({ action: 'block', reads: 'conversation' });
    expect(screen.queryByTestId('guard-reads-note')).toBeNull();
    fireEvent.click(radio('The last message and what follows it'));
    expect(onChange).toHaveBeenCalledExactlyOnceWith({ reads: 'latest' });
  });

  it.each(['mask', 'redact'] as const)(
    'says why a step that can %s always reads the whole conversation',
    (action) => {
      mount({ action });
      expect(screen.getByTestId('guard-reads-note').textContent).toContain(
        'reads the whole conversation',
      );
      expect(screen.queryByRole('radiogroup', { name: 'What the guardrail reads' })).toBeNull();
    },
  );

  it('lets a request with an image or a file through unless told to stop it', () => {
    mount({ files: undefined });
    expect(
      screen.getByRole('radiogroup', { name: 'Requests with an image or a file' }),
    ).toBeDefined();
    expect(
      radio('Let them through (the guardrail reads text only)').getAttribute('aria-checked'),
    ).toBe('true');
    expect(screen.getByText(/images and files reach the model unread/)).toBeDefined();
    fireEvent.click(radio('Stop them'));
    expect(onChange).toHaveBeenCalledExactlyOnceWith({ files: 'block' });
  });

  it('says a stopped request never reaches the guardrail', () => {
    mount({ files: 'block' });
    expect(radio('Stop them').getAttribute('aria-checked')).toBe('true');
    expect(screen.getByText(/stopped before the guardrail is called/)).toBeDefined();
  });
});
