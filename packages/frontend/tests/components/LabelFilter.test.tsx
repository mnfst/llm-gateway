import { describe, it, expect, vi } from 'vitest';
import { createSignal } from 'solid-js';
import { fireEvent, render } from '@solidjs/testing-library';
import LabelFilter, { labelFilterOptionsFrom } from '../../src/components/LabelFilter';
import { LabelsCell } from '../../src/components/message-table-cells';
import type { MessageRow } from '../../src/components/message-table-types';

vi.mock('../../src/components/Select.jsx', () => ({
  default: (props: {
    value: string;
    placeholder?: string;
    onChange: (value: string) => void;
    options: Array<{ label: string; value: string }>;
  }) => (
    <select
      aria-label={props.placeholder}
      value={props.value}
      onChange={(e) => props.onChange(e.currentTarget.value)}
    >
      <option value="">{props.placeholder}</option>
      {props.options.map((option) => (
        <option value={option.value}>{option.label}</option>
      ))}
    </select>
  ),
}));

const options = [
  { name: 'team', values: ['growth', 'data'] },
  { name: 'project', values: ['website'] },
];

describe('LabelFilter', () => {
  it('shows the active filters as chips sorted by name', () => {
    const { container } = render(() => (
      <LabelFilter
        options={[]}
        labelFilters={{ team: 'growth', project: 'website' }}
        onChange={vi.fn()}
      />
    ));
    const chips = [...container.querySelectorAll('.label-filter__chip')].map((c) => c.textContent);
    expect(chips).toEqual(['project: website', 'team: growth']);
    // No names to offer: the picker stays hidden.
    expect(container.querySelector('.label-filter__picker')).toBeNull();
  });

  it('removes one filter and keeps the others', () => {
    const onChange = vi.fn();
    const { getByLabelText } = render(() => (
      <LabelFilter
        options={options}
        labelFilters={{ team: 'growth', project: 'website' }}
        onChange={onChange}
      />
    ));
    fireEvent.click(getByLabelText('Remove the filter team: growth'));
    expect(onChange).toHaveBeenCalledWith({ project: 'website' });
  });

  it('picks a name, then a value, and replaces the value of that name', () => {
    const onChange = vi.fn();
    const { getByLabelText, queryByLabelText } = render(() => (
      <LabelFilter options={options} labelFilters={{ team: 'data' }} onChange={onChange} />
    ));
    expect(queryByLabelText('Pick a team value')).toBeNull();

    fireEvent.change(getByLabelText('Labels'), { target: { value: 'team' } });
    const valueSelect = getByLabelText('Pick a team value') as HTMLSelectElement;
    expect([...valueSelect.options].map((o) => o.value)).toEqual(['', 'growth', 'data']);

    fireEvent.change(valueSelect, { target: { value: 'growth' } });
    expect(onChange).toHaveBeenCalledWith({ team: 'growth' });
    // The picker goes back to the name step.
    expect(queryByLabelText('Pick a team value')).toBeNull();
  });

  it('offers no value once the picked name leaves the options', () => {
    const [current, setCurrent] = createSignal(options);
    const { getByLabelText } = render(() => (
      <LabelFilter options={current()} labelFilters={{}} onChange={vi.fn()} />
    ));
    fireEvent.change(getByLabelText('Labels'), { target: { value: 'project' } });
    setCurrent([options[0]!]);
    const valueSelect = getByLabelText('Pick a project value') as HTMLSelectElement;
    expect([...valueSelect.options].map((o) => o.value)).toEqual(['']);
  });
});

describe('labelFilterOptionsFrom', () => {
  it('maps GET /labels to names with their values', () => {
    expect(
      labelFilterOptionsFrom([{ name: 'team', values: [{ value: 'growth' }, { value: 'data' }] }]),
    ).toEqual([{ name: 'team', values: ['growth', 'data'] }]);
  });

  it('answers no option when the list is missing or not an array', () => {
    expect(labelFilterOptionsFrom(null)).toEqual([]);
    expect(labelFilterOptionsFrom(undefined)).toEqual([]);
  });
});

describe('LabelsCell', () => {
  const row = (labels?: Record<string, string>) =>
    ({ id: 'r1', timestamp: '2026-06-04T10:00:00Z', labels }) as unknown as MessageRow;

  it('shows the labels of the request key as chips', () => {
    const { container } = render(() => (
      <table>
        <tbody>
          <tr>{LabelsCell(row({ team: 'growth' }))}</tr>
        </tbody>
      </table>
    ));
    expect(container.querySelector('.msg-labels-cell .label-chip')?.textContent).toBe(
      'team: growth',
    );
    // The row's click handler skips links, so the chip opens the label page.
    expect(container.querySelector('.msg-labels-cell a.label-chip')?.getAttribute('href')).toBe(
      '/labels/team/growth',
    );
  });

  it('shows a dash when the key has no label', () => {
    const { container } = render(() => (
      <table>
        <tbody>
          <tr>{LabelsCell(row())}</tr>
        </tbody>
      </table>
    ));
    expect(container.querySelector('.msg-labels-cell')?.textContent).toBe('\u2014');
  });
});
