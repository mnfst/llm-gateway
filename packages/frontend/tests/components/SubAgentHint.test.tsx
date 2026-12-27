import { describe, it, expect } from 'vitest';
import { fireEvent, render, screen } from '@solidjs/testing-library';
import HermesSetup from '../../src/components/HermesSetup';
import OpenClawSetup from '../../src/components/OpenClawSetup';

const props = { apiKey: null, keyPrefix: null, baseUrl: 'http://localhost:3001/v1' };

describe('SubAgentHint', () => {
  it.each([
    ['OpenClaw', OpenClawSetup],
    ['Hermes', HermesSetup],
  ])('tells %s users to set up the main agent only, on both tabs', (_name, Setup) => {
    render(() => <Setup {...props} />);

    for (const tab of screen.getAllByRole('tab')) {
      fireEvent.click(tab);
      expect(screen.getByText(/Set this up once, on your main agent/)).toBeDefined();
    }
    const link = screen.getByRole('link', { name: 'Using several agents' });
    expect(link.getAttribute('href')).toContain('/docs/llm-gateway#sub-agents-and-multiple-agents');
    expect(link.getAttribute('rel')).toBe('noopener noreferrer');
  });
});
