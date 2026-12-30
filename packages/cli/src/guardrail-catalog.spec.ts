import { GUARDRAIL_CATEGORY_CATALOG, GUARDRAIL_SERVICE_CATALOG } from './guardrail-catalog.gen';

const {
  deriveServices,
  deriveCategories,
  // eslint-disable-next-line @typescript-eslint/no-require-imports
} = require('../scripts/generate-guardrail-catalog.cjs') as {
  deriveServices: (shared: unknown) => unknown;
  deriveCategories: (shared: unknown) => unknown;
};
// eslint-disable-next-line @typescript-eslint/no-require-imports
const shared = require('manifest-shared');

const plain = (value: unknown): unknown => JSON.parse(JSON.stringify(value));

describe('guardrail catalog', () => {
  it('committed generated file matches manifest-shared (drift guard)', () => {
    // Same derivation the generator runs at build time: if this fails,
    // run `npm run gen --workspace=packages/cli` and commit the result.
    expect(plain(GUARDRAIL_SERVICE_CATALOG)).toEqual(plain(deriveServices(shared)));
    expect(plain(GUARDRAIL_CATEGORY_CATALOG)).toEqual(plain(deriveCategories(shared)));
  });

  it('gives every service a kind, and a decision model the decision kind', () => {
    const byId = new Map(GUARDRAIL_SERVICE_CATALOG.map((service) => [service.id, service]));
    expect(byId.get('presidio')).toMatchObject({ kind: 'guardrail', apiKey: 'none' });
    expect(byId.get('vercel_ai_gateway')).toMatchObject({ kind: 'decision', apiKey: 'required' });
    for (const service of GUARDRAIL_SERVICE_CATALOG) {
      expect(['guardrail', 'decision']).toContain(service.kind);
      expect(service.fields.length).toBeGreaterThan(0);
    }
  });
});
