import { CallHandler, ExecutionContext, Injectable, NestInterceptor } from '@nestjs/common';
import type { Request } from 'express';
import { Observable } from 'rxjs';
import { runAsDashboardRead } from '../../database/dashboard-capped-pool';

/**
 * Put this on every GET route that scans the request tables, before any cache
 * interceptor: its queries then share the dashboard's part of the connection
 * pool and cannot hold up agent traffic. Leave quick lookups without it, so they
 * do not queue behind the scans.
 */
@Injectable()
export class DashboardReadInterceptor implements NestInterceptor {
  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const { method } = context.switchToHttp().getRequest<Request>();
    if (method !== 'GET') return next.handle();
    // The cache interceptors run the handler on subscription, not on handle().
    return new Observable((subscriber) =>
      runAsDashboardRead(() => next.handle().subscribe(subscriber)),
    );
  }
}
