#!/usr/bin/env node
'use strict';
/**
 * Generates src/guardrail-catalog.gen.ts from manifest-shared so the CLI can
 * answer "which guardrails and decision models can I connect, and what does
 * each need?" offline while staying zero-runtime-dependency. Runs as part of
 * `npm run build`; the output is committed. The drift spec
 * (guardrail-catalog.spec.ts) fails whenever the committed file is stale.
 */
const fs = require('fs');
const path = require('path');

/** Every connectable service as manifest-shared describes it, plus its kind. */
function deriveServices(shared) {
  return shared.GUARDRAIL_PROVIDERS.map((def) => ({
    ...def,
    kind: shared.isDecisionProvider(def.id) ? 'decision' : 'guardrail',
  }));
}

/** The categories a service is listed under. */
function deriveCategories(shared) {
  return [...shared.GUARDRAIL_CATEGORIES];
}

async function main() {
  let shared;
  try {
    shared = require('manifest-shared');
  } catch (err) {
    if (err && err.code !== 'MODULE_NOT_FOUND') throw err;
    console.error(
      'manifest-shared is not built. Build it first:\n  npm run build --workspace=packages/shared',
    );
    process.exitCode = 1;
    return;
  }
  const services = deriveServices(shared);
  const categories = deriveCategories(shared);
  const out = `// GENERATED FILE: do not edit by hand.
// Source: manifest-shared (GUARDRAIL_PROVIDERS + GUARDRAIL_CATEGORIES).
// Refresh with: npm run gen (runs automatically in npm run build).

/** One setting of a connection. Settings are not secret; the API key is apart. */
export interface GuardrailCatalogField {
  key: string;
  label: string;
  kind: string;
  required: boolean;
  placeholder?: string;
  help?: string;
  /** The value the dashboard form starts with. */
  initial?: string;
  /** Known values. Any other value is accepted. */
  options?: readonly string[];
}

export interface GuardrailCatalogService {
  id: string;
  name: string;
  vendor: string;
  tagline: string;
  detects: readonly string[];
  categories: readonly string[];
  hosting: string;
  returns: string;
  /** Whether the service takes an API key. */
  apiKey: 'required' | 'optional' | 'none';
  apiKeyLabel: string;
  fields: readonly GuardrailCatalogField[];
  docsUrl: string;
  kind: 'guardrail' | 'decision';
}

export interface GuardrailCatalogCategory {
  id: string;
  label: string;
  description: string;
}

export const GUARDRAIL_CATEGORY_CATALOG: readonly GuardrailCatalogCategory[] = ${JSON.stringify(categories, null, 2)};

export const GUARDRAIL_SERVICE_CATALOG: readonly GuardrailCatalogService[] = ${JSON.stringify(services, null, 2)};
`;
  const dest = path.join(__dirname, '..', 'src', 'guardrail-catalog.gen.ts');
  // Formatted like the other generated files: the pre-commit hook prettifies
  // src/**/*.ts, so an unformatted write would differ from the committed file.
  const prettier = require('prettier');
  const config = await prettier.resolveConfig(dest);
  fs.writeFileSync(dest, await prettier.format(out, { ...config, filepath: dest }));
  console.log(`wrote ${dest}: ${services.length} services`);
}

module.exports = { deriveServices, deriveCategories };
if (require.main === module) main();
