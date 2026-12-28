import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import {
  AuthenticationRegistry,
  PasswordHasher,
  PasswordResetHandler,
  PasswordResetService,
  TokenService,
  type PasswordResetAccount,
  type PasswordResetLink,
} from '@nestjs/authentication';
import { ConfigService } from '@nestjs/config';
import { Mailer } from '@nestjs/mail';
import { AuditService } from '../audit/audit.service.js';
import type { Env } from '../config/env.schema.js';
import { UsersRepository } from '../users/users.repository.js';
import type { User } from '../users/user.types.js';
import { CredentialsService } from './credentials.service.js';
import { MongoEmailTokenStore } from './mongo-email-token.store.js';
import { renderPasswordChangedEmail, renderPasswordResetEmail } from './password-emails.js';

/** Working links one account can have at a time; more requests send nothing (no mail flood). */
const MAX_OUTSTANDING_LINKS = 3;

/**
 * Forgotten and changed passwords. The package's PasswordResetService makes and checks the links
 * (single use, 1 hour, void once the password changes) and calls back here for the account, the
 * email and the new hash. Neither route signs anyone in, so two-step login still applies after.
 */
@Injectable()
export class PasswordsService extends PasswordResetHandler {
  private readonly logger = new Logger(PasswordsService.name);
  private readonly resetEnabled: boolean;

  constructor(
    private readonly users: UsersRepository,
    private readonly credentials: CredentialsService,
    private readonly hasher: PasswordHasher,
    private readonly tokens: TokenService,
    private readonly resets: PasswordResetService,
    private readonly links: MongoEmailTokenStore,
    private readonly mailer: Mailer,
    private readonly audit: AuditService,
    registry: AuthenticationRegistry,
    config: ConfigService<Env, true>,
  ) {
    super();
    // With the module's `passwordReset` option, which needs WEB_APP_URL too (authentication.config.ts).
    this.resetEnabled = !!config.get('WEB_APP_URL', { infer: true });
    if (this.resetEnabled) registry.registerHandler('passwordReset', this);
  }

  /** Returns before the account is looked up: the answer never tells whether one exists. */
  requestReset(email: string) {
    this.assertResetEnabled();
    this.resets.request(email);
  }

  async reset(token: string, password: string) {
    this.assertResetEnabled();
    const result = await this.resets.reset(token, password);
    if (!result) throw new BadRequestException('This link is not valid or has expired; ask for a new one');
    const user = await this.users.findById(result.userId);
    if (user) await this.notifyChanged(user);
  }

  /** 403, not 401: the access token is fine, and clients answer a 401 by refreshing it. */
  async change(user: User, currentPassword: string, newPassword: string) {
    if (!(await this.credentials.verify(user.email, currentPassword))) throw new ForbiddenException('Wrong password');
    if (currentPassword === newPassword) throw new BadRequestException('Choose a password different from the current one');
    await this.users.updatePasswordHash(user.id, await this.hasher.hash(newPassword));
    await this.tokens.revokeAll(user.id);
    void this.audit.record({
      action: 'auth.password_changed',
      actorId: user.id,
      resourceType: 'user',
      resourceId: user.id,
    });
    await this.notifyChanged(user);
  }

  // ── PasswordResetHandler ──────────────────────────────────────────────────

  /** Disabled accounts get no link, and a link sent before disabling stops working. */
  async findUser(email: string): Promise<PasswordResetAccount | null> {
    const found = await this.users.findCredentials(email);
    if (!found || found.user.status !== 'active') return null;
    return { id: found.user.id, email: found.user.email, passwordHash: found.passwordHash };
  }

  async send({ userId, email, url }: PasswordResetLink) {
    if ((await this.links.countOutstanding(userId, 'password-reset')) > MAX_OUTSTANDING_LINKS) {
      this.logger.warn('Password reset email not sent: too many working links already', { userId });
      return;
    }
    try {
      await this.mailer.send({ to: email, ...renderPasswordResetEmail(url) });
    } catch (error) {
      // The error's name only: its message could echo the link and its token.
      this.logger.error(`Password reset email could not be sent (${(error as Error).name})`, { userId });
    }
  }

  async updatePassword(userId: string, passwordHash: string) {
    await this.users.updatePasswordHash(userId, passwordHash);
  }

  // ──────────────────────────────────────────────────────────────────────────

  /** Best effort: the password has changed whether or not the email leaves. */
  private async notifyChanged(user: User) {
    try {
      await this.mailer.send({ to: user.email, ...renderPasswordChangedEmail() });
    } catch (error) {
      this.logger.error(`Password change email could not be sent (${(error as Error).name})`, { userId: user.id });
    }
  }

  private assertResetEnabled() {
    if (!this.resetEnabled) throw new ServiceUnavailableException('Password reset needs WEB_APP_URL to build the link');
  }
}
