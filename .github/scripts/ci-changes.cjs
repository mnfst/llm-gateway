#!/usr/bin/env node
// Decides which CI suites a pull request or a push to main needs, from the files
// it changes.
//
//   node ci-changes.cjs                   writes backend/frontend/cli/migrations
//                                         to $GITHUB_OUTPUT (or stdout locally)
//   node ci-changes.cjs --replay-pattern  prints the Jest path pattern of the
//                                         migration replay e2e specs
//
// Env: EVENT_NAME (github.event_name), BASE_SHA (the commit to compare HEAD to).
// Any other event runs everything. So does a diff that fails.
'use strict';

const { execFileSync } = require('node:child_process');
const { appendFileSync, existsSync, readFileSync } = require('node:fs');
const path = require('node:path');

// e2e specs that replay old migrations against seeded data. They import mostly
// frozen migration and backfill code, so they can only break when a file they
// import (directly or not), the entities, the e2e harness or the specs change.
const MIGRATION_REPLAY_SPECS = [
  'custom-provider-fk-data-loss',
  'custom-provider-fk-migrations',
  'custom-providers-lift-migrations',
  'message-error-code-migrations',
  'request-backfill-fallbacks',
  'seed-playground-agents-migrations',
  'tenant-scoping-migrations',
  'user-provider-backfill-migrations',
];

const REPLAY_PATTERN = `/test/(${MIGRATION_REPLAY_SPECS.join('|')})\\.e2e-spec\\.ts$`;

// Files every package depends on: a change here runs every suite.
const COMMON = [
  /^package(-lock)?\.json$/,
  /^turbo\.json$/,
  /^tsconfig[^/]*\.json$/,
  /^packages\/shared\//,
  /^\.github\/workflows\/ci\.yml$/,
  /^\.github\/scripts\/ci-changes\.cjs$/,
];

const AREAS = {
  backend: [/^packages\/backend\//],
  frontend: [/^packages\/frontend\//],
  // The CLI embeds the agent skill, and its tests compare the two.
  cli: [/^packages\/cli\//, /^\.claude\/skills\/mnfst-cli\//],
  migrations: [
    // Loaded by glob in some replay specs, so not visible in their imports.
    /^packages\/backend\/src\/database\//,
    /^packages\/backend\/src\/entities\//,
    /^packages\/backend\/package\.json$/,
    /^packages\/backend\/tsconfig[^/]*\.json$/,
    /^packages\/backend\/test\/(e2e-database|global-setup|global-teardown|setup-worker-database)\.ts$/,
    /^packages\/backend\/test\/jest-e2e\.json$/,
  ],
};

const REPO_ROOT = path.resolve(__dirname, '../..');
const IMPORT_RE = /(?:from\s+|require\(\s*|import\(\s*)['"](\.{1,2}\/[^'"]+)['"]/g;

function resolveImport(fromFile, spec) {
  const base = path.resolve(path.dirname(fromFile), spec);
  for (const candidate of [
    base,
    `${base}.ts`,
    `${base}.tsx`,
    `${base}.js`,
    path.join(base, 'index.ts'),
  ]) {
    if (/\.(ts|tsx|js)$/.test(candidate) && existsSync(candidate)) return candidate;
  }
  return null;
}

/** Repo-relative paths of every local file the replay specs import, transitively. */
function replayDependencies() {
  const seen = new Set();
  const queue = MIGRATION_REPLAY_SPECS.map((name) =>
    path.join(REPO_ROOT, `packages/backend/test/${name}.e2e-spec.ts`),
  );
  while (queue.length > 0) {
    const file = queue.pop();
    if (seen.has(file) || !existsSync(file)) continue;
    seen.add(file);
    for (const match of readFileSync(file, 'utf8').matchAll(IMPORT_RE)) {
      const resolved = resolveImport(file, match[1]);
      if (resolved && !seen.has(resolved)) queue.push(resolved);
    }
  }
  return new Set([...seen].map((f) => path.relative(REPO_ROOT, f).split(path.sep).join('/')));
}

function changedFiles() {
  if (!['pull_request', 'push'].includes(process.env.EVENT_NAME) || !process.env.BASE_SHA) {
    return null;
  }
  try {
    const out = execFileSync('git', ['diff', '--name-only', process.env.BASE_SHA, 'HEAD'], {
      encoding: 'utf8',
    });
    return out.split('\n').filter(Boolean);
  } catch (err) {
    console.error(`git diff failed, running every suite: ${err.message}`);
    return null;
  }
}

function decide(files, replayDeps = replayDependencies()) {
  const everything = files === null || files.some((f) => COMMON.some((re) => re.test(f)));
  const result = {};
  for (const [area, patterns] of Object.entries(AREAS)) {
    result[area] = everything || files.some((f) => patterns.some((re) => re.test(f)));
  }
  result.migrations = result.migrations || (!everything && files.some((f) => replayDeps.has(f)));
  return result;
}

function main() {
  if (process.argv.includes('--replay-pattern')) {
    process.stdout.write(REPLAY_PATTERN);
    return;
  }
  const files = changedFiles();
  const lines = Object.entries(decide(files)).map(([k, v]) => `${k}=${v}`);
  console.log(files === null ? 'Running every suite.' : `${files.length} changed files.`);
  console.log(lines.join('\n'));
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `${lines.join('\n')}\n`);
}

if (require.main === module) main();

module.exports = { decide, replayDependencies, REPLAY_PATTERN, MIGRATION_REPLAY_SPECS };
