import { BadRequestException, Body, Controller, ForbiddenException, Get, HttpCode, Post } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Authenticate, CurrentUser, MfaService, TokenService } from '@nestjs/authentication';
import { Can } from '@nestjs/authorization';
import {
  ApiBearerAuth,
  ApiConflictResponse,
  ApiForbiddenResponse,
  ApiNoContentResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { Env } from '../config/env.schema.js';
import { hasAnyRole, type User } from '../users/user.types.js';
import {
  mfaConfirmSchema,
  mfaEnrollSchema,
  type MfaConfirmInput,
  type MfaEnrollInput,
} from './auth.schemas.js';
import { AUTH_THROTTLE } from './auth.throttle.js';
import { CredentialsService } from './credentials.service.js';
import { mfaRequired, WithoutMfa } from './mfa.guard.js';
import { MFA_REQUIRED_ROLES, MfaPolicy } from './mfa.policy.js';

/**
 * Two-step login (TOTP) for staff: an authenticator app plus one-time recovery codes.
 * Setting it up: `enroll` (password) → scan the URI → `confirm` (first code) → sign in again with
 * a code. Changing or removing it needs a sign-in that used a second factor. The audit trail
 * records these through the package's events (src/audit/audit-events.listener.ts).
 */
@ApiTags('auth: two-step login')
@ApiBearerAuth()
@ApiForbiddenResponse({ description: 'Not a staff account' })
@Can(MfaPolicy, 'use')
@Controller('auth/mfa')
export class MfaController {
  private readonly required: boolean;

  constructor(
    private readonly mfa: MfaService,
    private readonly tokens: TokenService,
    private readonly credentials: CredentialsService,
    config: ConfigService<Env, true>,
  ) {
    this.required = mfaRequired(config);
  }

  @ApiOperation({ summary: 'Check your two-step login' })
  @Get()
  @WithoutMfa(true)
  @ApiOkResponse({ description: '{ enabled, required, recoveryCodesLeft }' })
  async status(@CurrentUser() user: User) {
    const [enabled, recoveryCodesLeft] = await Promise.all([
      this.mfa.isEnrolled(user.id),
      this.mfa.remainingRecoveryCodes(user.id),
    ]);
    return { enabled, required: this.required && hasAnyRole(user, MFA_REQUIRED_ROLES), recoveryCodesLeft };
  }

  @ApiOperation({
    summary: 'Start setting up two-step login',
    description: 'Asks for the password: a stolen access token must not be able to add its own authenticator.',
  })
  @Post('enroll')
  @HttpCode(200)
  @WithoutMfa(true)
  @Throttle(AUTH_THROTTLE)
  @ApiOkResponse({ description: '{ secret, uri }: show `uri` as a QR code. Not active until confirmed' })
  @ApiConflictResponse({ description: 'Already on: use replace' })
  async enroll(@CurrentUser() user: User, @Body({ schema: mfaEnrollSchema }) body: MfaEnrollInput) {
    await this.checkPassword(user, body.password);
    return this.mfa.enroll(user.id, user.email);
  }

  @ApiOperation({
    summary: 'Start moving to a new authenticator',
    description: 'Stages a new authenticator; the current one keeps working until `confirm`.',
  })
  @Post('replace')
  @HttpCode(200)
  @Authenticate({ mfa: true })
  @Throttle(AUTH_THROTTLE)
  @ApiOkResponse({ description: '{ secret, uri } of the new authenticator' })
  @ApiUnauthorizedResponse({ description: '`mfa_required`: this sign-in used no second factor' })
  async replace(@CurrentUser() user: User, @Body({ schema: mfaEnrollSchema }) body: MfaEnrollInput) {
    await this.checkPassword(user, body.password);
    return this.mfa.enroll(user.id, user.email, { replace: true });
  }

  @ApiOperation({
    summary: 'Confirm the authenticator with a code',
    description:
      'Turns the new authenticator on, with its first code. Every session is signed out (they had no ' +
      'second factor, or the old one), so the client signs in again with the next code.',
  })
  @Post('confirm')
  @HttpCode(200)
  @WithoutMfa(true)
  @Throttle(AUTH_THROTTLE)
  @ApiOkResponse({ description: '{ recoveryCodes }: shown once. Sign in again with a code' })
  async confirm(@CurrentUser() user: User, @Body({ schema: mfaConfirmSchema }) body: MfaConfirmInput) {
    if (!(await this.mfa.confirm(user.id, body.code))) {
      throw new BadRequestException('Wrong or expired code, or no setup in progress');
    }
    const recoveryCodes = await this.mfa.generateRecoveryCodes(user.id);
    await this.tokens.revokeAll(user.id);
    return { recoveryCodes };
  }

  @ApiOperation({ summary: 'Get new recovery codes', description: 'Replaces every recovery code, used or not.' })
  @Post('recovery-codes')
  @HttpCode(200)
  @Authenticate({ mfa: true })
  @Throttle(AUTH_THROTTLE)
  @ApiOkResponse({ description: '{ recoveryCodes }: shown once' })
  @ApiUnauthorizedResponse({ description: '`mfa_required`: this sign-in used no second factor' })
  async recoveryCodes(@CurrentUser() user: User) {
    return { recoveryCodes: await this.mfa.generateRecoveryCodes(user.id) };
  }

  @ApiOperation({
    summary: 'Turn off two-step login',
    description: 'Where the role requires two-step login, use replace instead.',
  })
  @Post('disable')
  @HttpCode(204)
  @Authenticate({ mfa: true })
  @Throttle(AUTH_THROTTLE)
  @ApiNoContentResponse({ description: 'Two-step login is off for this account' })
  @ApiUnauthorizedResponse({ description: '`mfa_required`: this sign-in used no second factor' })
  async disable(@CurrentUser() user: User, @Body({ schema: mfaEnrollSchema }) body: MfaEnrollInput) {
    if (this.required && hasAnyRole(user, MFA_REQUIRED_ROLES)) {
      throw new ForbiddenException('Two-step login is required for this account');
    }
    await this.checkPassword(user, body.password);
    await this.mfa.disable(user.id);
  }

  /** 403, not 401: the access token is fine, and clients answer a 401 by refreshing it. */
  private async checkPassword(user: User, password: string) {
    if (!(await this.credentials.verify(user.email, password))) throw new ForbiddenException('Wrong password');
  }
}
