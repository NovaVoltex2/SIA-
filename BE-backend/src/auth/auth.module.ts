import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { UsersModule } from '../users/users.module.js';
import { AuthController } from './auth.controller.js';
import { AuthStoresModule } from './auth-stores.module.js';
import { AuthEventsListener } from './auth-events.listener.js';
import { CredentialsService } from './credentials.service.js';
import { JwtAuth } from './jwt.auth.js';
import { MfaController } from './mfa.controller.js';
import { MfaGuard } from './mfa.guard.js';
import { MfaPolicy } from './mfa.policy.js';
import { PasswordsController } from './passwords.controller.js';
import { PasswordsService } from './passwords.service.js';

/**
 * Sign-in with bearer tokens. AuthenticationModule.forRootAsync() (global guard, TokenService,
 * PasswordHasher) is registered in AppModule, before AuthorizationModule; both come before this
 * module, so MfaGuard runs after them.
 */
@Module({
  imports: [UsersModule, AuthStoresModule],
  controllers: [AuthController, MfaController, PasswordsController],
  providers: [CredentialsService, PasswordsService, JwtAuth, AuthEventsListener, MfaPolicy, { provide: APP_GUARD, useClass: MfaGuard }],
  exports: [CredentialsService],
})
export class AuthModule {}
