import {
  BadRequestException,
  Injectable,
  type CallHandler,
  type ExecutionContext,
  type NestInterceptor,
} from '@nestjs/common';
import type { Request } from 'express';
import type { Observable } from 'rxjs';
import { RESERVED_TAG_NAMES, validateTagName } from 'manifest-shared';

/** Body fields whose object keys are tag names. */
const TAG_MAP_FIELDS = ['tags', 'set', 'set_tags'] as const;

/**
 * Refuses a reserved tag name used as a key of a tag map in the body.
 *
 * The global ValidationPipe strips `constructor` and `__proto__` keys from the
 * body before any validator runs, so the DTO validators never see them: a
 * PATCH with `{ tags: { constructor: 'x' } }` used to answer 200 and replace
 * the key's tags with `{}`. Interceptors run before pipes, so this one reads
 * the body as it was parsed and answers the same 400 the validators give.
 */
@Injectable()
export class ReservedTagNamesInterceptor implements NestInterceptor {
  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const body = context.switchToHttp().getRequest<Request>().body as unknown;
    const error = reservedTagNameError(body);
    if (error) throw new BadRequestException([error]);
    return next.handle();
  }
}

/** The 400 sentence for the first reserved name used as a tag map key, or null. */
export function reservedTagNameError(body: unknown): string | null {
  if (typeof body !== 'object' || body === null) return null;
  for (const field of TAG_MAP_FIELDS) {
    const map: unknown = (body as Record<string, unknown>)[field];
    if (typeof map !== 'object' || map === null || Array.isArray(map)) continue;
    for (const name of RESERVED_TAG_NAMES) {
      if (Object.prototype.hasOwnProperty.call(map, name)) {
        return `${field}: ${validateTagName(name)}`;
      }
    }
  }
  return null;
}
