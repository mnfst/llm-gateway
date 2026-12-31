import {
  canCreateUser,
  CLOUD_SIGNUPS_DISABLED_MESSAGE,
  isUndeliverableEmail,
  runAsDemoSeeder,
  SELF_HOSTING_GUIDE_URL,
  SIGNUPS_DISABLED_MESSAGE,
  signupsDisabledMessage,
  signupsEnabled,
} from './signup-policy';

describe('signupsEnabled', () => {
  it.each(['true', '1', 'yes', 'on', ' TRUE '])('opens sign-ups for %p', (value) => {
    expect(signupsEnabled({ SIGNUPS_ENABLED: value })).toBe(true);
  });

  it.each(['false', '0', 'no', 'off', 'False', 'maybe', ''])('closes sign-ups for %p', (value) => {
    expect(signupsEnabled({ SIGNUPS_ENABLED: value })).toBe(false);
  });

  it('defaults to closed', () => {
    expect(signupsEnabled({})).toBe(false);
  });

  it('does not follow the deployment mode', () => {
    const saved = { signups: process.env['SIGNUPS_ENABLED'], mode: process.env['MANIFEST_MODE'] };
    delete process.env['SIGNUPS_ENABLED'];
    try {
      process.env['MANIFEST_MODE'] = 'selfhosted';
      expect(signupsEnabled()).toBe(false);
      process.env['MANIFEST_MODE'] = 'cloud';
      expect(signupsEnabled()).toBe(false);
      process.env['SIGNUPS_ENABLED'] = 'true';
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

describe('signupsDisabledMessage', () => {
  it('sends a self-hosted visitor to the administrator', () => {
    expect(signupsDisabledMessage(true)).toBe(SIGNUPS_DISABLED_MESSAGE);
  });

  it('sends a Manifest Cloud visitor to the self-hosting guide', () => {
    expect(signupsDisabledMessage(false)).toBe(CLOUD_SIGNUPS_DISABLED_MESSAGE);
    expect(CLOUD_SIGNUPS_DISABLED_MESSAGE).toContain(SELF_HOSTING_GUIDE_URL);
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
