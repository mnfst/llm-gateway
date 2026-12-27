import { getMetadataArgsStorage } from 'typeorm';
import { AgentApiKey } from './agent-api-key.entity';
import { Tenant } from './tenant.entity';
import { Agent } from './agent.entity';

describe('AgentApiKey entity', () => {
  describe('TypeORM relation callbacks', () => {
    it('ManyToOne callback resolves to Tenant', () => {
      const relations = getMetadataArgsStorage().relations.filter((r) => r.target === AgentApiKey);
      const manyToOne = relations.find((r) => r.relationType === 'many-to-one');
      expect(manyToOne).toBeDefined();
      const resolved = (manyToOne!.type as () => unknown)();
      expect(resolved).toBe(Tenant);
    });

    it('OneToOne callback resolves to Agent with inverse side', () => {
      const relations = getMetadataArgsStorage().relations.filter((r) => r.target === AgentApiKey);
      const oneToOne = relations.find((r) => r.relationType === 'one-to-one');
      expect(oneToOne).toBeDefined();
      const resolved = (oneToOne!.type as () => unknown)();
      expect(resolved).toBe(Agent);

      // Invoke the inverse side callback
      const agent = new Agent();
      agent.apiKey = new AgentApiKey();
      const inverseFn = oneToOne!.inverseSideProperty as (obj: Agent) => unknown;
      expect(inverseFn(agent)).toBe(agent.apiKey);
    });
  });
});
