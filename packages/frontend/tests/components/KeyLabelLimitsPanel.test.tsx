import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@solidjs/testing-library';

const mocks = vi.hoisted(() => ({ getKeyLabelRules: vi.fn() }));

vi.mock('../../src/services/api.js', () => ({
  getKeyLabelRules: (...args: unknown[]) => mocks.getKeyLabelRules(...args),
}));

import KeyLabelLimitsPanel, { limitActionName } from '../../src/components/KeyLabelLimitsPanel';

const RULE = {
  id: 'r1',
  target_type: 'label',
  agent_name: null,
  label_name: 'project',
  label_value: 'website',
  metric_type: 'cost',
  threshold: 0.01,
  period: 'month',
  action: 'both',
  is_active: true,
  trigger_count: 3,
  created_at: '2026-12-15 10:00:00',
};

describe('KeyLabelLimitsPanel', () => {
  beforeEach(() => {
    mocks.getKeyLabelRules.mockReset();
  });

  it('lists the label limits of the key, read-only, each linking to its label page', async () => {
    mocks.getKeyLabelRules.mockResolvedValue([
      RULE,
      {
        ...RULE,
        id: 'r2',
        label_value: '..',
        metric_type: 'tokens',
        threshold: 1000,
        period: 'fortnight',
        action: 'notify',
        is_active: false,
        trigger_count: undefined,
      },
    ]);
    const { container } = render(() => <KeyLabelLimitsPanel agentName="demo-agent" />);
    await waitFor(() => expect(screen.getByText('Label limits')).toBeDefined());
    expect(mocks.getKeyLabelRules.mock.calls[0][0]).toBe('demo-agent');
    expect(
      screen.getByText(
        'These limits count every request that carries the label, from any key. Edit them on the label page.',
      ),
    ).toBeDefined();
    const chips = [...container.querySelectorAll('a.label-chip')];
    expect(chips.map((a) => a.textContent)).toEqual(['project: website', 'project: ..']);
    expect(chips[0]!.getAttribute('href')).toBe('/labels/project/website');
    const open = [...container.querySelectorAll('a.view-more-link')];
    expect(open.map((a) => a.getAttribute('href'))).toEqual([
      '/labels/project/website',
      '/messages?label.project=..',
    ]);
    expect(screen.getByText('$0.01')).toBeDefined();
    expect(screen.getByText('per month')).toBeDefined();
    expect(screen.getByText('fortnight')).toBeDefined();
    expect(screen.getByText('Block')).toBeDefined();
    expect(screen.getByText('Alert')).toBeDefined();
    expect(screen.getByText('3')).toBeDefined();
    expect(screen.getByText('0')).toBeDefined();
    expect(container.querySelectorAll('.notif-table__row--disabled').length).toBe(1);
    // Read-only: no menu, no edit.
    expect(screen.queryByLabelText('Rule options')).toBeNull();
  });

  it('renders nothing when no label limit applies, or when the read fails', async () => {
    mocks.getKeyLabelRules.mockResolvedValue([]);
    const first = render(() => <KeyLabelLimitsPanel agentName="demo-agent" />);
    await waitFor(() => expect(mocks.getKeyLabelRules).toHaveBeenCalled());
    expect(screen.queryByTestId('key-label-limits')).toBeNull();
    first.unmount();
    mocks.getKeyLabelRules.mockRejectedValue(new Error('down'));
    render(() => <KeyLabelLimitsPanel agentName="demo-agent" />);
    await waitFor(() => expect(mocks.getKeyLabelRules).toHaveBeenCalledTimes(2));
    expect(screen.queryByTestId('key-label-limits')).toBeNull();
  });

  it('names the action of a rule', () => {
    expect(limitActionName('notify')).toBe('Alert');
    expect(limitActionName('block')).toBe('Block');
    expect(limitActionName('both')).toBe('Block');
  });
});
