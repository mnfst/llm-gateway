import { getMetadataArgsStorage } from 'typeorm';
import { Agent } from './agent.entity';
import { AgentMessage } from './agent-message.entity';
import { ManifestRequest } from './request.entity';
import { Tenant } from './tenant.entity';
import { TenantTag } from './tenant-tag.entity';

function columnDefault(target: unknown, property: string): unknown {
  const column = getMetadataArgsStorage().columns.find(
    (c) => c.target === target && c.propertyName === property,
  );
  expect(column).toBeDefined();
  expect(column!.options.type).toBe('jsonb');
  return (column!.options.default as () => unknown)();
}

describe('tag columns', () => {
  it.each([
    [Agent, 'tags'],
    [ManifestRequest, 'tags'],
    [AgentMessage, 'tags'],
  ])('%p.%s is jsonb and defaults to an empty object', (target, property) => {
    expect(columnDefault(target, property)).toBe("'{}'::jsonb");
  });
});

describe('TenantTag entity', () => {
  it('belongs to a tenant', () => {
    const relation = getMetadataArgsStorage().relations.find(
      (r) => r.target === TenantTag && r.propertyName === 'tenant',
    );
    expect(relation).toBeDefined();
    expect((relation!.type as () => unknown)()).toBe(Tenant);
    expect(relation!.options.onDelete).toBe('CASCADE');
  });

  it('is keyed by tenant, name and value', () => {
    const primaries = getMetadataArgsStorage()
      .columns.filter((c) => c.target === TenantTag && c.options.primary)
      .map((c) => c.propertyName);
    expect(primaries).toEqual(['tenant_id', 'name', 'value']);
  });
});
