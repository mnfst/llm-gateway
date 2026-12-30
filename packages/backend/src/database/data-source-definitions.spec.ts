import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import type { MigrationInterface } from 'typeorm';
import { migrations } from './data-source-definitions';

describe('migration registry', () => {
  it('registers every source migration exactly once', () => {
    const sourceNames = readdirSync(join(__dirname, 'migrations'))
      .filter((file) => /^\d+-.+\.ts$/.test(file) && !file.endsWith('.spec.ts'))
      .map((file) => {
        const [, timestamp, description] = file.match(/^(\d+)-(.+)\.ts$/)!;
        return `${description}${timestamp}`;
      })
      .sort();
    const registeredNames = migrations.map((Migration) => Migration.name).sort();

    expect(registeredNames).toEqual(sourceNames);
  });

  it('keeps the name TypeORM stores for each applied migration', () => {
    for (const Migration of migrations) {
      const migration: MigrationInterface = new Migration();
      expect(migration.name ?? Migration.name).toBe(Migration.name);
    }
  });
});
