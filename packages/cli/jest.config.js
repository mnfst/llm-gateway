/** @type {import('jest').Config} */
module.exports = {
  preset: 'ts-jest',
  testEnvironment: 'node',
  roots: ['<rootDir>/src'],
  testMatch: ['**/*.spec.ts'],
  collectCoverageFrom: ['src/**/*.ts'],
  coverageDirectory: 'coverage',
  // On disk with the checkout, not in a temp dir that is often RAM-backed.
  cacheDirectory: '<rootDir>/.cache/jest',
  ...(process.env.CI ? {} : { maxWorkers: '50%' }),
};
