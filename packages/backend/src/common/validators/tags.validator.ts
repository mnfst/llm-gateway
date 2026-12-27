import {
  ValidateIf,
  registerDecorator,
  type ValidationArguments,
  type ValidationOptions,
} from 'class-validator';
import {
  MAX_TAG_FILTERS,
  MAX_TAGS_PER_KEY,
  validateTagFilters,
  validateTagName,
  validateTags,
} from 'manifest-shared';

/**
 * A tag map (`{ name: value }`) of at most `max` pairs, each valid under C1.
 * The error message is the shared validator's sentence, so the API answer says
 * exactly what is wrong.
 */
export function IsTags(max: number = MAX_TAGS_PER_KEY, options?: ValidationOptions) {
  return function (object: object, propertyName: string): void {
    registerDecorator({
      name: 'isTags',
      target: object.constructor,
      propertyName,
      options,
      validator: {
        validate: (value: unknown) => validateTags(value, max) === null,
        defaultMessage: (args: ValidationArguments) =>
          `${args.property}: ${validateTags(args.value, max)}`,
      },
    });
  };
}

/**
 * An analytics tag filter (`tag.<name>=<value>` gathered into one map by
 * the query parser, C14, with `platform=<id>` under PLATFORM_FILTER_KEY).
 * Names and values follow C1, as they do on a key.
 */
export function IsTagFilters(max: number = MAX_TAG_FILTERS, options?: ValidationOptions) {
  return function (object: object, propertyName: string): void {
    registerDecorator({
      name: 'isTagFilters',
      target: object.constructor,
      propertyName,
      options,
      validator: {
        validate: (value: unknown) => validateTagFilters(value, max) === null,
        defaultMessage: (args: ValidationArguments) =>
          `tag filters: ${validateTagFilters(args.value, max)}`,
      },
    });
  };
}

/** The first problem of a list of tag names (C1), as a sentence, or null. */
function tagNamesError(value: unknown): string | null {
  if (!Array.isArray(value)) return 'Tag names must be a list.';
  for (const name of value) {
    const error = validateTagName(name);
    if (error) return error;
  }
  return null;
}

/**
 * A list of tag names, each valid under C1 (TAG_NAME_PATTERN, at most
 * TAG_NAME_MAX_LENGTH characters). The message names the first bad entry.
 */
export function IsTagNames(options?: ValidationOptions) {
  return function (object: object, propertyName: string): void {
    registerDecorator({
      name: 'isTagNames',
      target: object.constructor,
      propertyName,
      options,
      validator: {
        validate: (value: unknown) => tagNamesError(value) === null,
        defaultMessage: (args: ValidationArguments) =>
          `${args.property}: ${tagNamesError(args.value)}`,
      },
    });
  };
}

/**
 * Like IsOptional, but only for an absent field: `null` still runs the
 * validators, so `{"tags": null}` is a 400 that names the field instead of
 * reaching the service as "sent".
 */
export function IsOptionalNotNull(options?: ValidationOptions): PropertyDecorator {
  return ValidateIf((_object: object, value: unknown) => value !== undefined, options);
}
