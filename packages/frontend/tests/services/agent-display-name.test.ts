import { describe, it, expect } from 'vitest';

describe('agent-display-name', () => {
  it('initializes with null', async () => {
    const { agentDisplayName } = await import('../../src/services/agent-display-name.js');
    expect(agentDisplayName()).toBeNull();
  });

  it('setAgentDisplayName updates the signal', async () => {
    const { agentDisplayName, setAgentDisplayName } =
      await import('../../src/services/agent-display-name.js');

    setAgentDisplayName('Molly');
    expect(agentDisplayName()).toBe('Molly');
  });
});
