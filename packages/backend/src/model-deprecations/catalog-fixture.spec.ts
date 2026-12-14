import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseModelDeprecationCatalog } from './model-deprecation-catalog.parser';

type RawEntry = Record<string, unknown>;

export interface RawCatalog {
  [field: string]: unknown;
  providers: RawEntry[];
  models: RawEntry[];
}

/** The fixture document as raw JSON text. */
export const CATALOG_FIXTURE_TEXT = readFileSync(
  join(__dirname, '__fixtures__', 'catalog.v1.json'),
  'utf8',
);

/** A fresh, mutable copy of the fixture document. */
export function catalogFixture(): RawCatalog {
  return JSON.parse(CATALOG_FIXTURE_TEXT) as RawCatalog;
}

/** The day the fixture's dates are written around. */
export const FIXTURE_NOW = new Date('2026-11-27T10:00:00Z');

describe('catalogue fixture', () => {
  it('is a valid version 1 document', () => {
    const catalog = parseModelDeprecationCatalog(catalogFixture());

    expect(catalog.providers.size).toBe(4);
    // Seven entries, one of them with an outcome this version does not know.
    expect(catalog.modelCount).toBe(6);
  });
});
