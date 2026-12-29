import { Body, Controller, HttpCode, Post } from '@nestjs/common';
import { CurrentUser, Public } from '@nestjs/authentication';
import { Can } from '@nestjs/authorization';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiForbiddenResponse,
  ApiNoContentResponse,
  ApiOperation,
  ApiServiceUnavailableResponse,
  ApiTags,
  ApiTooManyRequestsResponse,
} from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { User } from '../users/user.types.js';
import {
  changePasswordSchema,
  forgotPasswordSchema,
  resetPasswordSchema,
  type ChangePasswordInput,
  type ForgotPasswordInput,
  type ResetPasswordInput,
} from './auth.schemas.js';
import { AUTH_THROTTLE } from './auth.throttle.js';
import { WithoutMfa } from './mfa.guard.js';
import { PasswordsService } from './passwords.service.js';

@ApiTags('auth')
@ApiTooManyRequestsResponse({ description: 'Too many attempts; see Retry-After' })
@Throttle(AUTH_THROTTLE)
@Controller('auth/password')
export class PasswordsController {
  constructor(private readonly passwords: PasswordsService) {}

  @Public()
  @ApiOperation({
    summary: 'Ask for a password reset email',
    description: 'Emails a link to `WEB_APP_URL/reset-password?token=…`. Same answer for every address.',
  })
  @Post('forgot')
  @HttpCode(204)
  @ApiNoContentResponse({ description: 'If the address has an account, a link is on its way' })
  @ApiServiceUnavailableResponse({ description: 'WEB_APP_URL unset' })
  forgot(@Body({ schema: forgotPasswordSchema }) body: ForgotPasswordInput) {
    this.passwords.requestReset(body.email);
  }

  @Public()
  @ApiOperation({
    summary: 'Set a new password from the emailed link',
    description: 'Sets the password from an emailed link and signs every device out. Then sign in as usual.',
  })
  @Post('reset')
  @HttpCode(204)
  @ApiNoContentResponse({ description: 'The new password is set' })
  @ApiBadRequestResponse({ description: 'Invalid body, or a link that is unknown, used or expired' })
  async reset(@Body({ schema: resetPasswordSchema }) body: ResetPasswordInput) {
    await this.passwords.reset(body.token, body.password);
  }

  @ApiOperation({
    summary: 'Change your password',
    description: 'Signs every device out, this one included: sign in again with the new password.',
  })
  @Post('change')
  @HttpCode(204)
  @WithoutMfa(true)
  @Can.Anyone()
  @ApiBearerAuth()
  @ApiNoContentResponse({ description: 'The new password is set' })
  @ApiForbiddenResponse({ description: 'Wrong current password' })
  async change(@CurrentUser() user: User, @Body({ schema: changePasswordSchema }) body: ChangePasswordInput) {
    await this.passwords.change(user, body.currentPassword, body.newPassword);
  }
}
