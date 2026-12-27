import { BadRequestException, type CallHandler, type ExecutionContext } from '@nestjs/common';
import { of } from 'rxjs';
import {
  ReservedTagNamesInterceptor,
  reservedTagNameError,
} from './reserved-tag-names.interceptor';

function contextWithBody(body: unknown): ExecutionContext {
  return {
    switchToHttp: () => ({ getRequest: () => ({ body }) }),
  } as unknown as ExecutionContext;
}

describe('reservedTagNameError', () => {
  it.each(['constructor', 'prototype', '__proto__'])(
    'names the reserved key %s in tags and set',
    (name) => {
      for (const field of ['tags', 'set']) {
        const body = JSON.parse(`{"${field}":{"team":"a","${name}":"x"}}`) as unknown;
        expect(reservedTagNameError(body)).toBe(`${field}: The tag name "${name}" is reserved.`);
      }
    },
  );

  it('ignores an inherited constructor and ordinary names', () => {
    expect(reservedTagNameError({ tags: { team: 'a' } })).toBeNull();
    expect(reservedTagNameError({ tags: {} })).toBeNull();
  });

  it('ignores bodies and fields that are not tag maps', () => {
    expect(reservedTagNameError(undefined)).toBeNull();
    expect(reservedTagNameError(null)).toBeNull();
    expect(reservedTagNameError('text')).toBeNull();
    expect(reservedTagNameError({ tags: null, set: ['constructor'], name: 'x' })).toBeNull();
    // allowed_tags is gone: a reserved name there is no tag map to refuse.
    expect(reservedTagNameError({ allowed_tags: { constructor: ['x'] } })).toBeNull();
  });
});

describe('ReservedTagNamesInterceptor', () => {
  const interceptor = new ReservedTagNamesInterceptor();
  const next: CallHandler = { handle: () => of('handled') };

  it('passes a body without reserved names to the handler', (done) => {
    interceptor.intercept(contextWithBody({ tags: { team: 'a' } }), next).subscribe((value) => {
      expect(value).toBe('handled');
      done();
    });
  });

  it('answers 400 with the validator sentence for a reserved name', () => {
    const body = JSON.parse('{"tags":{"__proto__":"x"}}') as unknown;
    expect(() => interceptor.intercept(contextWithBody(body), next)).toThrow(BadRequestException);
    try {
      interceptor.intercept(contextWithBody(body), next);
    } catch (err) {
      expect((err as BadRequestException).getResponse()).toMatchObject({
        message: ['tags: The tag name "__proto__" is reserved.'],
        statusCode: 400,
      });
    }
  });
});
