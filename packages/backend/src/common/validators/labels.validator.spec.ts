import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { IsAllowedLabels, IsLabels } from './labels.validator';

class Probe {
  @IsLabels()
  labels?: unknown;

  @IsLabels(1)
  small?: unknown;

  @IsAllowedLabels()
  allowed?: unknown;
}

async function errorsFor(input: Record<string, unknown>): Promise<string[]> {
  const probe = plainToInstance(Probe, { labels: {}, small: {}, allowed: {}, ...input });
  const errors = await validate(probe);
  return errors.flatMap((e) => Object.values(e.constraints ?? {}));
}

describe('IsLabels', () => {
  it('accepts a valid map', async () => {
    await expect(errorsFor({ labels: { project: 'web', team: 'growth' } })).resolves.toEqual([]);
  });

  it('names the problem', async () => {
    await expect(errorsFor({ labels: { 'my project': 'x' } })).resolves.toEqual([
      'labels: The label name "my project" contains a space.',
    ]);
    const eleven = Object.fromEntries(Array.from({ length: 11 }, (_, i) => [`n${i}`, 'v']));
    await expect(errorsFor({ labels: eleven })).resolves.toEqual([
      'labels: A key holds at most 10 labels, and this one would hold 11.',
    ]);
  });

  it('honours a custom maximum', async () => {
    await expect(errorsFor({ small: { a: '1', b: '2' } })).resolves.toEqual([
      'small: A key holds at most 1 labels, and this one would hold 2.',
    ]);
  });
});

describe('IsAllowedLabels', () => {
  it('accepts a valid map and names a problem', async () => {
    await expect(errorsFor({ allowed: { project: ['demo'] } })).resolves.toEqual([]);
    await expect(errorsFor({ allowed: { project: [] } })).resolves.toEqual([
      'allowed: The allowed values of "project" must be a non-empty list.',
    ]);
  });
});
