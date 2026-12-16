import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@solidjs/testing-library';

const mocks = vi.hoisted(() => ({ getKeyTagRules: vi.fn() }));

vi.mock('../../src/services/api.js', () => ({
  getKeyTagRules: (...args: unknown[]) => mocks.getKeyTagRules(...args),
}));

import KeyTagLimitsPanel, { limitActionName } from '../../src/components/KeyTagLimitsPanel';

const RULE = {
  id: 'r1',
  target_type: 'tag',
  agent_name: null,
  tag_name: 'project',
  tag_value: 'website',
  metric_type: 'cost',
  threshold: 0.01,
  period: 'month',
  action: 'both',
  is_active: true,
  trigger_count: 3,
  created_at: '2026-12-15 10:00:00',
};

describe('KeyTagLimitsPanel', () => {
  beforeEach(() => {
    mocks.getKeyTagRules.mockReset();
  });

  it('lists the tag limits of the key, read-only, each linking to its tag page', async () => {
    mocks.getKeyTagRules.mockResolvedValue([
      RULE,
      {
        ...RULE,
        id: 'r2',
        tag_value: '..',
        metric_type: 'tokens',
        threshold: 1000,
        period: 'fortnight',
        action: 'notify',
        is_active: false,
        trigger_count: undefined,
      },
    ]);
    const { container } = render(() => <KeyTagLimitsPanel agentName="demo-agent" />);
    await waitFor(() => expect(screen.getByText('Tag limits')).toBeDefined());
    expect(mocks.getKeyTagRules.mock.calls[0][0]).toBe('demo-agent');
    expect(
      screen.getByText(
        'These limits count every request that carries the tag, from any key. Edit them on the tag page.',
      ),
    ).toBeDefined();
    const chips = [...container.querySelectorAll('a.tag-chip')];
    expect(chips.map((a) => a.textContent)).toEqual(['project: website', 'project: ..']);
    expect(chips[0]!.getAttribute('href')).toBe('/tags/project/website');
    const open = [...container.querySelectorAll('a.view-more-link')];
    expect(open.map((a) => a.getAttribute('href'))).toEqual([
      '/tags/project/website',
      '/messages?tag.project=..',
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

  it('renders nothing when no tag limit applies, and says so when the read fails', async () => {
    mocks.getKeyTagRules.mockResolvedValue([]);
    const first = render(() => <KeyTagLimitsPanel agentName="demo-agent" />);
    await waitFor(() => expect(mocks.getKeyTagRules).toHaveBeenCalled());
    expect(screen.queryByTestId('key-tag-limits')).toBeNull();
    expect(screen.queryByTestId('key-tag-limits-error')).toBeNull();
    first.unmount();
    mocks.getKeyTagRules.mockRejectedValue(new Error('down'));
    render(() => <KeyTagLimitsPanel agentName="demo-agent" />);
    await waitFor(() => expect(mocks.getKeyTagRules).toHaveBeenCalledTimes(2));
    expect(screen.queryByTestId('key-tag-limits')).toBeNull();
    // A failed read must not look like "no tag limit": one may still block the key.
    await waitFor(() =>
      expect(screen.getByTestId('key-tag-limits-error').textContent).toContain(
        'Could not load the tag limits',
      ),
    );
  });

  it('names the action of a rule', () => {
    expect(limitActionName('notify')).toBe('Alert');
    expect(limitActionName('block')).toBe('Block');
    expect(limitActionName('both')).toBe('Block');
  });
});
