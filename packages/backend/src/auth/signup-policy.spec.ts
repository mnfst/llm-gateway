import {
  canCreateUser,
  isUndeliverableEmail,
  runAsDemoSeeder,
  signupsEnabled,
} from './signup-policy';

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
    const saved = { signups: process.env['SIGNUPS_ENABLED'], mode: process.env['MANIFEST_MODE'] };
    delete process.env['SIGNUPS_ENABLED'];
    try {
      process.env['MANIFEST_MODE'] = 'selfhosted';
      expect(signupsEnabled()).toBe(false);
      process.env['MANIFEST_MODE'] = 'cloud';
      expect(signupsEnabled()).toBe(true);
    } finally {
      for (const [key, value] of [
        ['SIGNUPS_ENABLED', saved.signups],
        ['MANIFEST_MODE', saved.mode],
      ] as const) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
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

  it('lets the demo seeder create its users when sign-ups are closed, without a query', async () => {
    const conn = db(true);
    await expect(runAsDemoSeeder(() => canCreateUser(conn, false))).resolves.toBe(true);
    expect(conn.query).not.toHaveBeenCalled();
  });

  it('keeps sign-ups closed outside the demo seeder scope, even while it runs', async () => {
    let release!: () => void;
    const seeding = runAsDemoSeeder(() => new Promise<void>((resolve) => (release = resolve)));
    await expect(canCreateUser(db(true), false)).resolves.toBe(false);
    release();
    await seeding;
    await expect(canCreateUser(db(true), false)).resolves.toBe(false);
  });
});

describe('isUndeliverableEmail', () => {
  it.each([
    'probe@example.com',
    'race+1798443574@EXAMPLE.COM',
    'a@mail.example.org',
    'a@example.net',
    'nonexistent-probe-9@invalid.example',
    '1797674716@x.invalid',
    'qa@corp.test',
    'root@localhost',
    'me@printer.local',
    ' a@example.com. ',
  ])('refuses %s', (email) => {
    expect(isUndeliverableEmail(email)).toBe(true);
  });

  it.each([
    'jane@gmail.com',
    'jane@manifest.build',
    'jane@notexample.com',
    'jane@example.co',
    'jane@test.io',
    'jane@invalid.dev',
  ])('accepts %s', (email) => {
    expect(isUndeliverableEmail(email)).toBe(false);
  });

  it.each([undefined, null, '', 'no-at-sign', 'trailing@'])(
    'leaves a malformed address (%s) to the format check',
    (email) => {
      expect(isUndeliverableEmail(email)).toBe(false);
    },
  );
});
