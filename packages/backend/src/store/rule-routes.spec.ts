import type { ModelRoute, RuleRoutes } from 'manifest-shared';
import { sameRoutes, swapInRule } from './rule-routes';

const route = (model: string, keyLabel?: string): ModelRoute => ({
  provider: 'openai',
  authType: 'api_key',
  model,
  ...(keyLabel && { keyLabel }),
});
const [A, B, C, X] = ['a', 'b', 'c', 'x'].map((model) => route(model));
const rule = (part: Partial<RuleRoutes>): RuleRoutes => ({
  override_route: null,
  auto_assigned_route: null,
  fallback_routes: null,
  ...part,
});
const primary = (from: ModelRoute, to: ModelRoute | null) => ({ position: 0, from, to });

describe('swapInRule', () => {
  it('replaces the primary, an auto-assigned one included', () => {
    expect(swapInRule(rule({ override_route: A }), [primary(A, X)])!.routes).toEqual(
      rule({ override_route: X }),
    );
    expect(swapInRule(rule({ auto_assigned_route: A }), [primary(A, X)])!.routes).toEqual(
      rule({ override_route: X }),
    );
  });

  it('replaces a fallback and leaves the primary as it is stored', () => {
    const stored = rule({ auto_assigned_route: A, fallback_routes: [B, C] });
    expect(swapInRule(stored, [{ position: 2, from: C, to: X }])!.routes).toEqual({
      ...stored,
      fallback_routes: [B, X],
    });
    const orphan = rule({ fallback_routes: [B] });
    expect(swapInRule(orphan, [{ position: 1, from: B, to: X }])!.routes.fallback_routes).toEqual([
      X,
    ]);
    expect(swapInRule(orphan, [{ position: 1, from: B, to: null }])!.routes).toEqual(rule({}));
  });

  it('keeps a model once, where it is tried first', () => {
    const stored = rule({ override_route: A, fallback_routes: [B, route('c', 'Work')] });
    const first = swapInRule(stored, [primary(A, C)])!;
    expect(first.routes).toEqual(rule({ override_route: C, fallback_routes: [B] }));
    expect([...first.duplicates]).toEqual([0]);
    const last = swapInRule(stored, [{ position: 2, from: route('c', 'Work'), to: B }])!;
    expect(last.routes.fallback_routes).toEqual([B]);
    expect([...last.duplicates]).toEqual([2]);
  });

  it('keeps the same model on two connections, and doubles that were already there', () => {
    const stored = rule({
      override_route: A,
      fallback_routes: [route('b', 'Work'), route('b', 'Home'), C, C],
    });
    expect(swapInRule(stored, [primary(A, X)])!.routes.fallback_routes).toEqual(
      stored.fallback_routes,
    );
  });

  it('gives the place of a primary with no replacement to the first fallback', () => {
    const stored = rule({ override_route: A, fallback_routes: [B, C] });
    expect(swapInRule(stored, [primary(A, null)])!.routes).toEqual(
      rule({ override_route: B, fallback_routes: [C] }),
    );
    expect(swapInRule(rule({ override_route: A }), [primary(A, null)])!.routes).toEqual(rule({}));
  });

  it('refuses a swap that is not what is stored', () => {
    expect(swapInRule(rule({ override_route: A }), [primary(B, X)])).toBeNull();
    expect(swapInRule(rule({}), [primary(A, X)])).toBeNull();
  });
});

it('compares rules whatever the order of the fields', () => {
  const turned = { model: 'a', authType: 'api_key', provider: 'openai', keyLabel: null } as const;
  expect(
    sameRoutes(rule({ override_route: A }), rule({ override_route: turned, fallback_routes: [] })),
  ).toBe(true);
  expect(sameRoutes(rule({ auto_assigned_route: A }), rule({ auto_assigned_route: B }))).toBe(
    false,
  );
});
