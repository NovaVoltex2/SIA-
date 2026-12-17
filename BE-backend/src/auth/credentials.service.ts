import { Injectable } from '@nestjs/common';
import { PasswordHasher } from '@nestjs/authentication';
import { UsersRepository, type NewUser } from '../users/users.repository.js';
import type { User } from '../users/user.types.js';

@Injectable()
export class CredentialsService {
  constructor(
    private readonly users: UsersRepository,
    private readonly passwordHasher: PasswordHasher,
  ) {}

  /** Creates the account with a hashed password. Duplicate email: 409 (from the repository). */
  async register(data: Omit<NewUser, 'passwordHash'> & { password: string }): Promise<User> {
    const { password, ...rest } = data;
    return this.users.create({ ...rest, passwordHash: await this.passwordHasher.hash(password) });
  }

  /**
   * The active user, or null when the email, the password or the account status is wrong.
   * The hash is always checked (a dummy one when the email is unknown), so the response time
   * doesn't reveal which emails are registered.
   */
  async verify(email: string, password: string): Promise<User | null> {
    const found = await this.users.findCredentials(email);
    const valid = await this.passwordHasher.verify(password, found?.passwordHash);
    if (!valid || !found || found.user.status !== 'active') return null;

    if (this.passwordHasher.needsRehash(found.passwordHash)) {
      await this.users.updatePasswordHash(found.user.id, await this.passwordHasher.hash(password));
    }
    return found.user;
  }
}
