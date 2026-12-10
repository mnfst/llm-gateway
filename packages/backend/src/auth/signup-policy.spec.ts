import { canCreateUser, signupsEnabled } from './signup-policy';

describe('signupsEnabled', () => {
  const cloud = () => false;
  const selfHosted = () => true;

  it.each(['true', '1', 'yes', 'on', ' TRUE '])('opens sign-ups for %p', (value) => {
    expect(signupsEnabled({ SIGNUPS_ENABLED: value }, selfHosted)).toBe(true);
  });

  it.each(['false', '0', 'no', 'off', 'False'])('closes sign-ups for %p', (value) => {
    expect(signupsEnabled({ SIGNUPS_ENABLED: value }, cloud)).toBe(false);
  });

  it('defaults to open on cloud', () => {
    expect(signupsEnabled({}, cloud)).toBe(true);
  });

  it('defaults to closed on self-hosted', () => {
    expect(signupsEnabled({}, selfHosted)).toBe(false);
  });

  it('ignores an unrecognised value and falls back to the mode default', () => {
    expect(signupsEnabled({ SIGNUPS_ENABLED: 'maybe' }, selfHosted)).toBe(false);
    expect(signupsEnabled({ SIGNUPS_ENABLED: '' }, cloud)).toBe(true);
  });

  it('reads process.env and the real mode detection by default', () => {
    const saved = process.env['SIGNUPS_ENABLED'];
    process.env['SIGNUPS_ENABLED'] = 'false';
    try {
      expect(signupsEnabled()).toBe(false);
    } finally {
      if (saved === undefined) delete process.env['SIGNUPS_ENABLED'];
      else process.env['SIGNUPS_ENABLED'] = saved;
    }
  });
});

describe('canCreateUser', () => {
  const db = (exists: boolean | undefined) => ({
    query: jest.fn().mockResolvedValue({ rows: exists === undefined ? [] : [{ exists }] }),
  });

  it('allows any user when sign-ups are open, without a query', async () => {
    const conn = db(true);
    await expect(canCreateUser(conn, true)).resolves.toBe(true);
    expect(conn.query).not.toHaveBeenCalled();
  });

  it('allows the first user when sign-ups are closed (setup wizard)', async () => {
    await expect(canCreateUser(db(false), false)).resolves.toBe(true);
    await expect(canCreateUser(db(undefined), false)).resolves.toBe(true);
  });

  it('refuses another user when sign-ups are closed', async () => {
    await expect(canCreateUser(db(true), false)).resolves.toBe(false);
  });
});
