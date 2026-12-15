import {
  ValidateIf,
  registerDecorator,
  type ValidationArguments,
  type ValidationOptions,
} from 'class-validator';
import {
  MAX_LABEL_FILTERS,
  MAX_LABELS_PER_KEY,
  validateAllowedLabels,
  validateLabelFilters,
  validateLabelName,
  validateLabels,
} from 'manifest-shared';

/**
 * A label map (`{ name: value }`) of at most `max` pairs, each valid under C1.
 * The error message is the shared validator's sentence, so the API answer says
 * exactly what is wrong.
 */
export function IsLabels(max: number = MAX_LABELS_PER_KEY, options?: ValidationOptions) {
  return function (object: object, propertyName: string): void {
    registerDecorator({
      name: 'isLabels',
      target: object.constructor,
      propertyName,
      options,
      validator: {
        validate: (value: unknown) => validateLabels(value, max) === null,
        defaultMessage: (args: ValidationArguments) =>
          `${args.property}: ${validateLabels(args.value, max)}`,
      },
    });
  };
}

/**
 * An analytics label filter (`label.<name>=<value>` gathered into one map by
 * the query parser, C14). Names follow C1; a value may hold a comma or an
 * equals sign, which the header can store percent-encoded (S4-D1).
 */
export function IsLabelFilters(max: number = MAX_LABEL_FILTERS, options?: ValidationOptions) {
  return function (object: object, propertyName: string): void {
    registerDecorator({
      name: 'isLabelFilters',
      target: object.constructor,
      propertyName,
      options,
      validator: {
        validate: (value: unknown) => validateLabelFilters(value, max) === null,
        defaultMessage: (args: ValidationArguments) =>
          `label filters: ${validateLabelFilters(args.value, max)}`,
      },
    });
  };
}

/** A restriction map (`{ name: [values] }`), each name and value valid under C1. */
export function IsAllowedLabels(options?: ValidationOptions) {
  return function (object: object, propertyName: string): void {
    registerDecorator({
      name: 'isAllowedLabels',
      target: object.constructor,
      propertyName,
      options,
      validator: {
        validate: (value: unknown) => validateAllowedLabels(value) === null,
        defaultMessage: (args: ValidationArguments) =>
          `${args.property}: ${validateAllowedLabels(args.value)}`,
      },
    });
  };
}

/** The first problem of a list of label names (C1), as a sentence, or null. */
function labelNamesError(value: unknown): string | null {
  if (!Array.isArray(value)) return 'Label names must be a list.';
  for (const name of value) {
    const error = validateLabelName(name);
    if (error) return error;
  }
  return null;
}

/**
 * A list of label names, each valid under C1 (LABEL_NAME_PATTERN, at most
 * LABEL_NAME_MAX_LENGTH characters). The message names the first bad entry.
 */
export function IsLabelNames(options?: ValidationOptions) {
  return function (object: object, propertyName: string): void {
    registerDecorator({
      name: 'isLabelNames',
      target: object.constructor,
      propertyName,
      options,
      validator: {
        validate: (value: unknown) => labelNamesError(value) === null,
        defaultMessage: (args: ValidationArguments) =>
          `${args.property}: ${labelNamesError(args.value)}`,
      },
    });
  };
}

/**
 * Like IsOptional, but only for an absent field: `null` still runs the
 * validators, so `{"labels": null}` is a 400 that names the field instead of
 * reaching the service as "sent".
 */
export function IsOptionalNotNull(options?: ValidationOptions): PropertyDecorator {
  return ValidateIf((_object: object, value: unknown) => value !== undefined, options);
}
