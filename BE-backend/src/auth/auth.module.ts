import { Module } from '@nestjs/common';
import { UsersModule } from '../users/users.module.js';
import { AuthController } from './auth.controller.js';
import { AuthEventsListener } from './auth-events.listener.js';
import { CredentialsService } from './credentials.service.js';
import { JwtAuth } from './jwt.auth.js';
import { MongoRefreshTokenStore } from './mongo-refresh-token.store.js';

/**
 * Sign-in with bearer tokens. AuthenticationModule.forRootAsync() (global guard, TokenService,
 * PasswordHasher) is registered in AppModule, before AuthorizationModule.
 */
@Module({
  imports: [UsersModule],
  controllers: [AuthController],
  providers: [CredentialsService, JwtAuth, MongoRefreshTokenStore, AuthEventsListener],
  exports: [CredentialsService],
})
export class AuthModule {}
