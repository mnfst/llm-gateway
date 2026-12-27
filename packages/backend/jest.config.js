// CI and coverage runs type-check inside ts-jest: transpile-only output emits
// `typeof X === "function" ? X : Object` decorator metadata, which Codecov
// counts as partial lines. Any other local run only transpiles, for about a
// quarter of the CPU and a third of the memory. Types are checked by
// `npx tsc -p tsconfig.e2e.json`.
const isCI = Boolean(process.env.CI);
const typeCheck =
  isCI || process.argv.some((arg) => /^--(coverage|collectCoverage)(=true)?$/.test(arg));

/** @type {import('jest').Config} */
module.exports = {
  moduleFileExtensions: ['js', 'json', 'ts', 'tsx'],
  rootDir: 'src',
  testRegex: '.*\\.spec\\.ts$',
  transform: {
    '^.+\\.tsx?$': typeCheck
      ? 'ts-jest'
      : ['ts-jest', { tsconfig: '<rootDir>/../tsconfig.spec.json' }],
  },
  // Inside the checkout, not the system temp dir: that one is often RAM-backed
  // and keeps the cache of every deleted worktree. Not in node_modules either,
  // because CI saves that folder and shares it between jobs.
  cacheDirectory: '<rootDir>/../.cache/jest',
  // Leaves room for whatever else runs on a developer machine.
  ...(isCI ? {} : { maxWorkers: '50%' }),
  collectCoverageFrom: [
    '**/*.ts',
    '!**/*.spec.ts',
    '!main.ts',
    '!instrument.ts',
    '!**/database/migrations/**',
    '!**/database/datasource.ts',
    '!**/database/data-source-definitions.ts',
    '!**/database/migrate.ts',
    '!**/*.module.ts',
    '!**/otlp/interfaces/index.ts',
    '!**/otlp/proto/**',
  ],
  coverageDirectory: '../coverage',
  testEnvironment: 'node',
};
