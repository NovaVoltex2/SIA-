import { Injectable } from '@nestjs/common';
import {
  AuthenticationRegistry,
  JwtBearerProvider,
  type JwtClaims,
} from '@nestjs/authentication';
import { UsersRepository } from '../users/users.repository.js';
import type { User } from '../users/user.types.js';
import './authentication-types.js';

/**
 * `Authorization: Bearer <access token>`, verified with the module's accessToken options.
 * The user is loaded on every request: a disabled account or a role change applies at once,
 * and roles are never read from token claims.
 */
@Injectable()
export class JwtAuth extends JwtBearerProvider<User> {
  constructor(
    private readonly users: UsersRepository,
    registry: AuthenticationRegistry,
  ) {
    super();
    registry.registerProvider(this, { order: 1 });
  }

  async validate({ sub }: JwtClaims) {
    if (!sub) return null;
    const user = await this.users.findById(sub);
    return user?.status === 'active' ? user : null;
  }
}
