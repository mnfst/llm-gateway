import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render } from '@solidjs/testing-library';

const mockParams = { agentName: 'demo-agent' };
const mockLocation = { search: '', hash: '' };

vi.mock('@solidjs/router', () => ({
  Navigate: (props: { href: string }) => <div data-testid="navigate" data-href={props.href} />,
  useParams: () => mockParams,
  useLocation: () => mockLocation,
}));

import AgentWorkflowRedirect from '../../src/pages/AgentWorkflowRedirect';

const target = () => {
  const { container } = render(() => <AgentWorkflowRedirect />);
  return container.querySelector('[data-testid="navigate"]')?.getAttribute('data-href');
};

describe('AgentWorkflowRedirect', () => {
  beforeEach(() => {
    mockParams.agentName = 'demo-agent';
    mockLocation.search = '';
    mockLocation.hash = '';
  });

  it('sends the former Workflow tab to the Routing tab of the key', () => {
    expect(target()).toBe('/keys/demo-agent/routing');
  });

  it('keeps the query and the hash of the old URL', () => {
    mockLocation.search = '?run=abc';
    mockLocation.hash = '#runs';
    expect(target()).toBe('/keys/demo-agent/routing?run=abc#runs');
  });

  it('does not encode a key name twice', () => {
    mockParams.agentName = 'team%20a';
    expect(target()).toBe('/keys/team%20a/routing');
  });
});
