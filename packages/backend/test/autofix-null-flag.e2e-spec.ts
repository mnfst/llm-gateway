import { INestApplication } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { createTestApp, TEST_TENANT_ID } from './helpers';
import { Agent } from '../src/entities/agent.entity';
import { AutofixService } from '../src/routing/autofix/autofix.service';

/**
 * Regression for the prod bug where Autofix silently never ran for any agent
 * that had never toggled it — i.e. `autofix_enabled = NULL`, the default state
 * that is supposed to inherit the deployment-mode default (ON in cloud).
 *
 * `AutofixService.loadAgentConfig` looked the agent up with
 * `findOne({ where: { id, tenant_id }, select: ['autofix_enabled'] })`. TypeORM's
 * entity transformer treats a row whose only selected column is NULL as "no
 * entity" and returns null, so every NULL-flag agent looked not-found and
 * resolved to `enabled: false`. The mocked unit tests missed it because the mock
 * returns a truthy object; only a real datasource reproduces it. The fix adds
 * the always-present primary key to the select.
 */
let app: INestApplication;
let ds: DataSource;

beforeAll(async () => {
  process.env['MANIFEST_MODE'] = 'cloud';
  app = await createTestApp();
  ds = app.get(DataSource);
});

afterAll(async () => {
  await app.close();
});

describe('Autofix NULL-flag agent lookup (real TypeORM)', () => {
  it('resolves an agent whose autofix_enabled is NULL to the mode default', async () => {
    await ds.getRepository(Agent).save({
      id: 'nullflag-agent',
      name: 'nullflag-agent',
      tenant_id: TEST_TENANT_ID,
      autofix_enabled: null,
    });

    const context = await app
      .get(AutofixService)
      .getHealingContext(TEST_TENANT_ID, 'nullflag-agent');
    expect(context).not.toBeNull();
  });
});
