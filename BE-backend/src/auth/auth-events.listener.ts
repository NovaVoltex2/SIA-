import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { AuthenticationEvents } from '@nestjs/authentication';
import { AuthorizationEvents } from '@nestjs/authorization';
import type { Subscription } from 'rxjs';

/**
 * Security-relevant auth events to the logs (CloudWatch, Observe), for alerting. The audit
 * module stores them too (src/audit/audit-events.listener.ts). A reused refresh token means one was stolen;
 * a locked second factor means someone who knows the password is guessing codes.
 */
@Injectable()
export class AuthEventsListener implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger('AuthEvents');
  private readonly subscriptions: Subscription[] = [];

  constructor(
    private readonly authentication: AuthenticationEvents,
    private readonly authorization: AuthorizationEvents,
  ) {}

  onModuleInit() {
    this.subscriptions.push(
      this.authentication.events$.subscribe((event) => {
        const suspicious = event.type === 'refresh-token-reused' || (event.type === 'mfa-failed' && event.locked);
        const level = suspicious ? 'warn' : 'log';
        // Without the address someone typed in the "forgot password" form: it is personal data.
        const { email: _, ...logged } = event as typeof event & { email?: string };
        this.logger[level](`authentication: ${event.type}`, { event: logged });
      }),
      this.authorization.events$.subscribe((event) => {
        this.logger.warn('authorization denied', {
          policy: event.policy,
          ability: event.ability,
          reason: 'reason' in event ? event.reason : undefined,
          userId: (event.user as { id?: string } | null)?.id,
        });
      }),
    );
  }

  onModuleDestroy() {
    for (const subscription of this.subscriptions) subscription.unsubscribe();
  }
}
