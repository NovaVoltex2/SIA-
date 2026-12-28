import { type CanActivate, type ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Reflector } from '@nestjs/core';
import type { JwtClaims } from '@nestjs/authentication';
import type { Env } from '../config/env.schema.js';
import { hasAnyRole, type User } from '../users/user.types.js';
import { MFA_REQUIRED_ROLES } from './mfa.policy.js';

/** Whether rights officers and admins must sign in with a second factor (`MFA_REQUIRED`). */
export function mfaRequired(config: ConfigService<Env, true>): boolean {
  return config.get('MFA_REQUIRED', { infer: true }) ?? config.get('NODE_ENV', { infer: true }) === 'production';
}

/** Reachable without a second factor even where one is required: what setting it up needs. */
export const WithoutMfa = Reflector.createDecorator<true>();

/**
 * Global guard, after authentication and authorization: with MFA_REQUIRED, an account with one of
 * MFA_REQUIRED_ROLES whose sign-in had no second factor gets 403 `mfa_setup_required` everywhere
 * except `@WithoutMfa(true)` and public routes. A session it can't read counts as unverified.
 */
@Injectable()
export class MfaGuard implements CanActivate {
  private readonly enabled: boolean;

  constructor(
    config: ConfigService<Env, true>,
    private readonly reflector: Reflector,
  ) {
    this.enabled = mfaRequired(config);
  }

  canActivate(context: ExecutionContext): boolean {
    if (!this.enabled) return true;
    const { user, session } = context.switchToHttp().getRequest<{ user?: User | null; session?: JwtClaims | null }>();
    if (!user || !hasAnyRole(user, MFA_REQUIRED_ROLES)) return true;
    if (Array.isArray(session?.amr) && session.amr.includes('mfa')) return true;
    if (this.reflector.getAllAndOverride(WithoutMfa, [context.getHandler(), context.getClass()])) return true;
    throw new ForbiddenException({
      error: 'mfa_setup_required',
      message: 'This account needs two-step login: set it up, then sign in with a code',
    });
  }
}
