import { HttpException, HttpStatus } from '@nestjs/common';

export function optionalTrimmedStringQuery(
  value: string | string[] | undefined,
  name: string,
): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== 'string') {
    throw new HttpException(`${name} query parameter must be a string`, HttpStatus.BAD_REQUEST);
  }
  return value.trim() || undefined;
}

/** One value or several (`?models=a&models=b`). */
export function optionalStringListQuery(
  value: string | string[] | undefined,
  name: string,
): string[] | undefined {
  if (value === undefined) return undefined;
  const values = Array.isArray(value) ? value : [value];
  if (values.length === 0 || values.some((item) => typeof item !== 'string' || !item.trim())) {
    throw new HttpException(`${name} must be a list of non-empty strings`, HttpStatus.BAD_REQUEST);
  }
  return values;
}
