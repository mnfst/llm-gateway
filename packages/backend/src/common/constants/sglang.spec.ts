/**
 * `SGLANG_HOST` is the only knob a Docker or LAN install has, and three docs
 * plus the compose file tell users to set it. Pin both halves of the contract.
 */

describe('SGLANG_HOST', () => {
  const original = process.env['SGLANG_HOST'];

  afterEach(() => {
    if (original === undefined) {
      delete process.env['SGLANG_HOST'];
    } else {
      process.env['SGLANG_HOST'] = original;
    }
    jest.resetModules();
  });

  it('defaults to the loopback port SGLang listens on', () => {
    delete process.env['SGLANG_HOST'];
    jest.resetModules();

    const { SGLANG_HOST } = require('./sglang') as typeof import('./sglang');

    expect(SGLANG_HOST).toBe('http://localhost:30000');
  });

  it('takes the endpoint from the environment when set', () => {
    process.env['SGLANG_HOST'] = 'http://host.docker.internal:30000';
    jest.resetModules();

    const { SGLANG_HOST } = require('./sglang') as typeof import('./sglang');

    expect(SGLANG_HOST).toBe('http://host.docker.internal:30000');
  });
});
