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
  ApiOperation,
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
import { AUTH_THROTTLE } from './auth.throttle.js';
import { CredentialsService } from './credentials.service.js';
import { WithoutMfa } from './mfa.guard.js';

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

  @Public()
  @Throttle(AUTH_THROTTLE)
  @ApiOperation({
    summary: 'Sign up as a student',
    description: 'Student self-registration. Staff accounts are created by admins.',
  })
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
  @ApiOperation({
    summary: 'Sign in',
    description:
      'Returns the access token to send as `Authorization: Bearer`. An account with two-step login ' +
      'also needs `code` or `recoveryCode`.',
  })
  @Post('sign-in')
  @HttpCode(200)
  @ApiOkResponse({ description: '{ user, accessToken, expiresIn, refreshToken }' })
  @ApiUnauthorizedResponse({ description: 'Wrong email or password, a disabled account, or `error: mfa_required` (send `code` or `recoveryCode`)' })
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
    // An account with two-step login gets no tokens without a valid code: 401 `mfa_required`
    // (said only once the password is right). MfaService limits guesses per account.
    const tokens = await this.tokens.issue(user.id, {
      method: 'password',
      secondFactor: { code: body.code, recoveryCode: body.recoveryCode },
    });
    await this.users.touchLastLogin(user.id);
    return { user, ...tokens };
  }

  @Public()
  @Throttle(AUTH_THROTTLE)
  @ApiOperation({
    summary: 'Get a new access token',
    description:
      'Spends the refresh token and returns a new pair. Reusing a spent token is a 401 and revokes the ' +
      'whole sign-in (both holders must sign in again): it means it was stolen.',
  })
  @Post('refresh')
  @HttpCode(200)
  @ApiOkResponse({ description: '{ accessToken, expiresIn, refreshToken }' })
  @ApiUnauthorizedResponse({ description: 'Unknown, expired, revoked or reused refresh token' })
  refresh(@Body({ schema: refreshTokenSchema }) body: RefreshTokenInput) {
    return this.tokens.refresh(body.refreshToken);
  }

  @Public()
  @Throttle(AUTH_THROTTLE)
  @ApiOperation({
    summary: 'Sign out of this device',
    description: 'Signs this device out. Same answer for unknown tokens (RFC 7009).',
  })
  @Post('sign-out')
  @HttpCode(204)
  @ApiNoContentResponse({ description: 'The refresh token no longer works' })
  async signOut(@Body({ schema: refreshTokenSchema }) body: RefreshTokenInput) {
    await this.tokens.revoke(body.refreshToken);
  }

  @ApiOperation({ summary: 'Get your account' })
  @Get('me')
  @WithoutMfa(true)
  @Can.Anyone()
  @ApiBearerAuth()
  @ApiOkResponse({ description: 'The signed-in user' })
  @ApiUnauthorizedResponse({ description: 'Missing, invalid or expired access token' })
  me(@CurrentUser() user: User) {
    return user;
  }
}
