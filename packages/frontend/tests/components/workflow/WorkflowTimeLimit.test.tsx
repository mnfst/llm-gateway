import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@solidjs/testing-library';
import WorkflowTimeLimit, { toSeconds } from '../../../src/components/workflow/WorkflowTimeLimit';

const onChange = vi.fn();
const mount = (valueMs = 8000) =>
  render(() => (
    <WorkflowTimeLimit
      id="limit"
      valueMs={valueMs}
      minMs={200}
      maxMs={30_000}
      hint="Past it, the step is skipped."
      onChange={onChange}
    />
  ));
const field = () => screen.getByLabelText('Wait at most (seconds)') as HTMLInputElement;
const type = (value: string) => fireEvent.change(field(), { target: { value } });

beforeEach(() => vi.clearAllMocks());

describe('toSeconds', () => {
  it('writes milliseconds as seconds, to a tenth', () => {
    expect(toSeconds(8000)).toBe('8');
    expect(toSeconds(500)).toBe('0.5');
    expect(toSeconds(1249)).toBe('1.2');
  });
});

describe('WorkflowTimeLimit', () => {
  it('shows the limit in seconds, with what a step accepts', () => {
    mount();
    expect(field().value).toBe('8');
    expect(field().min).toBe('0.2');
    expect(field().max).toBe('30');
    expect(screen.getByText('Past it, the step is skipped. From 0.2 to 30 seconds.')).toBeDefined();
    expect(field().getAttribute('aria-describedby')).toBeNull();
  });

  it('takes a number of seconds and keeps it in milliseconds', () => {
    mount();
    type('2.5');
    expect(onChange).toHaveBeenCalledExactlyOnceWith(2500);
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('says so when it brings a value back to the longest a step can wait', () => {
    mount();
    type('120');
    expect(onChange).toHaveBeenCalledExactlyOnceWith(30_000);
    expect(field().value).toBe('30');
    expect(screen.getByRole('status').textContent).toBe(
      'Set to 30 seconds, the longest a step can wait.',
    );
    expect(field().getAttribute('aria-describedby')).toBe('limit-note');
    // A value inside the range takes the note away.
    type('5');
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('says so when it brings a value back to the shortest a step can wait', () => {
    mount();
    type('0.05');
    expect(onChange).toHaveBeenCalledExactlyOnceWith(200);
    expect(screen.getByRole('status').textContent).toBe(
      'Set to 0.2 seconds, the shortest a step can wait.',
    );
  });

  it.each(['', '0', '-3'])('puts the last value back for "%s", and asks for a number', (typed) => {
    mount();
    type(typed);
    expect(onChange).not.toHaveBeenCalled();
    expect(field().value).toBe('8');
    expect(screen.getByRole('status').textContent).toBe(
      'Enter a number of seconds, from 0.2 to 30 seconds.',
    );
  });
});
