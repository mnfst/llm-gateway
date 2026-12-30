import { describe, expect, it } from 'vitest';
import { keyWorkflowPath } from '../../src/services/key-paths';

describe('keyWorkflowPath', () => {
  it('leads to the Workflow tab of the key, with its name encoded', () => {
    expect(keyWorkflowPath('support')).toBe('/keys/support/workflow');
    expect(keyWorkflowPath('team a/b')).toBe('/keys/team%20a%2Fb/workflow');
  });
});
