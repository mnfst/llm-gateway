import {
  registerDecorator,
  type ValidationArguments,
  type ValidationOptions,
} from 'class-validator';
import { MAX_LABELS_PER_KEY, validateAllowedLabels, validateLabels } from 'manifest-shared';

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
