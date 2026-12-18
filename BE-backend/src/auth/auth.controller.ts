import {
  Body,
  Controller,
  Get,
  HttpCode,
  Post,
  UnauthorizedException,
} from '@nestjs/common';
import { CurrentUser, Public, TokenService } from '@nestjs/authentication';
import { Can } from '@nestjs/authorization';
import {
  ApiBearerAuth,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiNoContentResponse,
  ApiOkResponse,
  ApiTags,
  ApiTooManyRequestsResponse,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { AuditService } from '../audit/audit.service.js';
import { UsersRepository } from '../users/users.repository.js';
import type { User } from '../users/user.types.js';
import {
  refreshTokenSchema,
  registerSchema,
  signInSchema,
  type RefreshTokenInput,
  type RegisterInput,
  type SignInInput,
} from './auth.schemas.js';
import { CredentialsService } from './credentials.service.js';

/** Stricter than the global limit: these routes are what attackers guess against. Per client IP. */
const AUTH_THROTTLE = { default: { limit: 10, ttl: 60_000 } };
const INVALID_CREDENTIALS = 'Invalid email or password';

@ApiTags('auth')
@ApiTooManyRequestsResponse({ description: 'Too many attempts; see Retry-After' })
@Controller('auth')
export class AuthController {
  constructor(
    private readonly credentials: CredentialsService,
    private readonly tokens: TokenService,
    private readonly users: UsersRepository,
    private readonly audit: AuditService,
  ) {}

  /** Student self-registration. Staff accounts are created by admins. */
  @Public()
  @Throttle(AUTH_THROTTLE)
  @Post('register')
  @ApiCreatedResponse({ description: 'The new student account and its first tokens' })
  @ApiConflictResponse({ description: 'An account with this email already exists' })
  async register(@Body({ schema: registerSchema }) body: RegisterInput) {
    const user = await this.credentials.register({
      email: body.email,
      password: body.password,
      displayName: body.displayName,
      roles: ['student'],
      student: {
        institution: body.institution,
        ...(body.matricule && { matricule: body.matricule }),
        ...(body.faculty && { faculty: body.faculty }),
      },
    });
    const tokens = await this.tokens.issue(user.id, { method: 'password' });
    await this.users.touchLastLogin(user.id);
    return { user, ...tokens };
  }

  @Public()
  @Throttle(AUTH_THROTTLE)
  @Post('sign-in')
  @HttpCode(200)
  @ApiOkResponse({ description: '{ user, accessToken, expiresIn, refreshToken }' })
  @ApiUnauthorizedResponse({ description: 'Wrong email or password, or a disabled account' })
  async signIn(@Body({ schema: signInSchema }) body: SignInInput) {
    const user = await this.credentials.verify(body.email, body.password);
    // Same answer for an unknown email, a wrong password and a disabled account.
    if (!user) {
      // The attempted address isn't stored: it may be a typo, or a password typed in the wrong field.
      void this.audit.record({
        action: 'auth.sign_in_failed',
        outcome: 'failure',
        actorId: null,
        resourceType: 'session',
      });
      throw new UnauthorizedException(INVALID_CREDENTIALS);
    }
    const tokens = await this.tokens.issue(user.id, { method: 'password' });
    await this.users.touchLastLogin(user.id);
    return { user, ...tokens };
  }

  /**
   * Spends the refresh token and returns a new pair. Reusing a spent token is a 401 and
   * revokes the whole sign-in (both holders must sign in again): it means it was stolen.
   */
  @Public()
  @Throttle(AUTH_THROTTLE)
  @Post('refresh')
  @HttpCode(200)
  @ApiOkResponse({ description: '{ accessToken, expiresIn, refreshToken }' })
  @ApiUnauthorizedResponse({ description: 'Unknown, expired, revoked or reused refresh token' })
  refresh(@Body({ schema: refreshTokenSchema }) body: RefreshTokenInput) {
    return this.tokens.refresh(body.refreshToken);
  }

  /** Signs this device out. Same answer for unknown tokens (RFC 7009). */
  @Public()
  @Throttle(AUTH_THROTTLE)
  @Post('sign-out')
  @HttpCode(204)
  @ApiNoContentResponse({ description: 'The refresh token no longer works' })
  async signOut(@Body({ schema: refreshTokenSchema }) body: RefreshTokenInput) {
    await this.tokens.revoke(body.refreshToken);
  }

  @Get('me')
  @Can.Anyone()
  @ApiBearerAuth()
  @ApiOkResponse({ description: 'The signed-in user' })
  @ApiUnauthorizedResponse({ description: 'Missing, invalid or expired access token' })
  me(@CurrentUser() user: User) {
    return user;
  }
}
