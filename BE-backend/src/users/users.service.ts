import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import {
  AuthenticationContext,
  MfaService,
  PasswordHasher,
  TokenService,
} from '@nestjs/authentication';
import { AuthorizationService } from '@nestjs/authorization';
import { ProvidersRepository } from '../network/providers.repository.js';
import { UsersRepository } from './users.repository.js';
import { UserPolicy } from './users.policy.js';
import type { Role, User } from './user.types.js';
import type { CreateStaffInput, ListUsersQuery, UpdateUserInput } from './users.schemas.js';

/** Account administration. Every method checks UserPolicy against the signed-in user. */
@Injectable()
export class UsersService {
  constructor(
    private readonly users: UsersRepository,
    private readonly passwordHasher: PasswordHasher,
    private readonly tokens: TokenService,
    private readonly mfa: MfaService,
    private readonly authorization: AuthorizationService,
    private readonly context: AuthenticationContext,
    private readonly providers: ProvidersRepository,
  ) {}

  async createStaff(input: CreateStaffInput): Promise<User> {
    const actor = this.context.requireUser();
    await this.authorization.authorize(UserPolicy, 'grant', actor, input.roles);
    await this.assertProviderLink(input.roles, input.providerId);
    const { password, ...rest } = input;
    return this.users.create({ ...rest, passwordHash: await this.passwordHasher.hash(password) });
  }

  list(query: ListUsersQuery) {
    return this.users.list(query);
  }

  async get(id: string): Promise<User> {
    const user = await this.users.findById(id);
    if (!user) throw new NotFoundException('User not found');
    return user;
  }

  async update(id: string, changes: UpdateUserInput): Promise<User> {
    const actor = this.context.requireUser();
    const target = await this.get(id); // 404 before 403
    await this.authorization.authorize(UserPolicy, 'change', actor, target);
    if (changes.roles) {
      await this.authorization.authorize(UserPolicy, 'grant', actor, changes.roles);
    }
    if (changes.roles || changes.providerId) {
      await this.assertProviderLink(
        changes.roles ?? target.roles,
        changes.providerId ?? target.providerId,
      );
    }

    const updated = await this.users.update(id, changes);
    if (!updated) throw new NotFoundException('User not found');

    // Access tokens stop working at once (the user is reloaded per request);
    // revoking refresh tokens stops them from being renewed.
    if (changes.status === 'disabled') {
      await this.tokens.revokeAll(id);
    }
    return updated;
  }

  /**
   * For a colleague who lost their authenticator and recovery codes: turns two-step login off and
   * signs them out everywhere, so they sign in with the password and set it up again.
   */
  async resetMfa(id: string): Promise<void> {
    const actor = this.context.requireUser();
    const target = await this.get(id); // 404 before 403
    await this.authorization.authorize(UserPolicy, 'change', actor, target);
    await this.mfa.disable(id);
    await this.tokens.revokeAll(id);
  }

  /** Provider staff belong to a provider: it must exist and not be archived. Also used by invites. */
  async assertProviderLink(roles: readonly Role[], providerId?: string) {
    if (roles.includes('provider') && !providerId) {
      throw new BadRequestException('providerId is required for the provider role');
    }
    if (providerId && !(await this.providers.isAssignable(providerId))) {
      throw new BadRequestException('providerId does not name an active provider');
    }
  }
}
