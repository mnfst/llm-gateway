import { ValidationPipe } from '@nestjs/common';
import type { ValidationError } from 'class-validator';
import { TAG_FILTERS_FIELD } from '../utils/tag-query-parser';

/** What the default message `property tag_filters should not exist` says instead. */
export const TAG_FILTERS_REFUSED_MESSAGE =
  'This endpoint does not take tag or platform filters (tag.<name>=<value>, platform=<id>).';

const UNKNOWN_TAG_FILTERS_MESSAGE = `property ${TAG_FILTERS_FIELD} should not exist`;

/**
 * The global pipe. The query parser moves `tag.<name>=<value>` and
 * `platform=<id>` into a `tag_filters` field the caller never sent, so on an
 * endpoint that takes no filter the whitelist would refuse that field by name.
 * This pipe says which parameters are refused instead; the error keeps its shape.
 */
class GlobalValidationPipe extends ValidationPipe {
  protected flattenValidationErrors(errors: ValidationError[]): string[] {
    return super
      .flattenValidationErrors(errors)
      .map((message) =>
        message === UNKNOWN_TAG_FILTERS_MESSAGE ? TAG_FILTERS_REFUSED_MESSAGE : message,
      );
  }
}

/** The global ValidationPipe; main.ts and the e2e helper both install it. */
export function createGlobalValidationPipe(): ValidationPipe {
  return new GlobalValidationPipe({
    transform: true,
    whitelist: true,
    // Reject requests carrying unknown fields with a 400 instead of silently
    // stripping them. `whitelist` alone drops extras without a signal, which
    // hides client/API misuse; forbidding them surfaces it and keeps the DTO
    // contract strict.
    forbidNonWhitelisted: true,
  });
}
