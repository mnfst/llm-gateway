/**
 * Jest environment for the e2e suites that must run in a non-UTC process
 * timezone (analytics-utc-days). A test file cannot set TZ itself: Jest hands
 * it a copy of process.env, so the process clock never sees the change. This
 * environment runs in the real process, sets TZ before the test file loads
 * and restores it on teardown, so the next file of a --runInBand run keeps
 * the original zone.
 */
const { TestEnvironment } = require('jest-environment-node');

const ZONE = 'Europe/Paris';

class ParisTimezoneEnvironment extends TestEnvironment {
  constructor(config, context) {
    // Set before super(), which copies process.env for the test file.
    const previousTz = process.env.TZ;
    process.env.TZ = ZONE;
    super(config, context);
    this.previousTz = previousTz;
  }

  async teardown() {
    if (this.previousTz === undefined) delete process.env.TZ;
    else process.env.TZ = this.previousTz;
    await super.teardown();
  }
}

module.exports = ParisTimezoneEnvironment;
