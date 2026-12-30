import { DECISION_PROVIDER_IDS, GUARDRAIL_PROVIDER_IDS } from 'manifest-shared';
import { GUARDRAIL_CLIENTS } from '../clients';

describe('GUARDRAIL_CLIENTS', () => {
  it('has a client for every guardrail of the catalogue, and none for a decision model', () => {
    const decisions: readonly string[] = DECISION_PROVIDER_IDS;
    const guardrails = GUARDRAIL_PROVIDER_IDS.filter((id) => !decisions.includes(id));
    expect(Object.keys(GUARDRAIL_CLIENTS).sort()).toEqual([...guardrails].sort());
    for (const client of Object.values(GUARDRAIL_CLIENTS))
      expect(client).toEqual(expect.any(Function));
  });
});
