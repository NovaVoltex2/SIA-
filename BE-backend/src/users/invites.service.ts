import {
  BadRequestException,
  ConflictException,
  GoneException,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { AuthenticationContext, PasswordHasher } from '@nestjs/authentication';
import { AuthorizationService } from '@nestjs/authorization';
import { ConfigService } from '@nestjs/config';
import { Mailer } from '@nestjs/mail';
import { Types } from 'mongoose';
import { AuditService } from '../audit/audit.service.js';
import type { Env } from '../config/env.schema.js';
import { renderInviteEmail } from './invite-email.js';
import {
  generateInviteToken,
  inviteExpiry,
  inviteLink,
  inviteSecretMatches,
  isInviteExpired,
  parseInviteToken,
} from './invite-token.js';
import type { UserInvite } from './invite.types.js';
import { InvitesRepository } from './invites.repository.js';
import { inviteView } from './invites.views.js';
import { UserPolicy } from './users.policy.js';
import { UsersRepository } from './users.repository.js';
import type { AcceptInviteInput, CreateInviteInput, ListInvitesQuery } from './users.schemas.js';
import { UsersService } from './users.service.js';
import type { User } from './user.types.js';

/** One answer for unknown, malformed, spent and revoked tokens. */
const INVALID_INVITE = 'This invitation link is not valid';
const EXPIRED_INVITE = 'This invitation link has expired; ask an administrator for a new one';

/**
 * Staff invites. Admins invite by email; who may invite which roles follows `UserPolicy.grant`
 * (admin roles need a super_admin), and provider staff need an active provider, as for
 * `POST /admin/users`. The invitee accepts with the emailed token, a name and a password.
 */
@Injectable()
export class InvitesService {
  private readonly logger = new Logger(InvitesService.name);

  constructor(
    private readonly invites: InvitesRepository,
    private readonly users: UsersRepository,
    private readonly usersService: UsersService,
    private readonly passwordHasher: PasswordHasher,
    private readonly authorization: AuthorizationService,
    private readonly context: AuthenticationContext,
    private readonly mailer: Mailer,
    private readonly config: ConfigService<Env, true>,
    private readonly audit: AuditService,
  ) {}

  async create(input: CreateInviteInput) {
    const actor = this.context.requireUser();
    const webAppUrl = this.webAppUrl();
    await this.authorization.authorize(UserPolicy, 'grant', actor, input.roles);
    await this.usersService.assertProviderLink(input.roles, input.providerId);
    await this.assertNoAccount(input.email);
    await this.invites.expireLapsed(input.email);

    const id = new Types.ObjectId().toString();
    const { token, tokenHash } = generateInviteToken(id);
    const invite = await this.invites.create({
      id,
      email: input.email,
      roles: input.roles,
      ...(input.providerId && { providerId: input.providerId }),
      invitedBy: actor.id,
      tokenHash,
      expiresAt: inviteExpiry(new Date(), this.ttlHours()),
    });
    try {
      await this.sendEmail(invite, webAppUrl, token);
    } catch (error) {
      // An invite nobody received would block the email until it expires.
      await this.invites.transition(invite.id, 'pending', 'revoked', { revokedAt: new Date(), revokedBy: 'system' });
      throw this.mailFailure(error);
    }
    return inviteView(invite);
  }

  listPending(query: ListInvitesQuery) {
    return this.invites.listPending(query).then(({ items, nextCursor }) => ({
      items: items.map((invite) => inviteView(invite)),
      nextCursor,
    }));
  }

  async revoke(id: string) {
    const actor = this.context.requireUser();
    const invite = await this.manageable(actor, id);
    const revoked = await this.invites.transition(invite.id, 'pending', 'revoked', {
      revokedAt: new Date(),
      revokedBy: actor.id,
    });
    if (!revoked) throw new ConflictException(`This invite is ${invite.status}`);
  }

  /** A new token and expiry, emailed again; the previous link stops working. */
  async resend(id: string) {
    const actor = this.context.requireUser();
    const webAppUrl = this.webAppUrl();
    const invite = await this.manageable(actor, id);
    if (invite.status !== 'pending') throw new ConflictException(`This invite is ${invite.status}`);
    await this.assertNoAccount(invite.email);
    const { token, tokenHash } = generateInviteToken(invite.id);
    const rotated = await this.invites.rotateToken(
      invite.id,
      tokenHash,
      inviteExpiry(new Date(), this.ttlHours()),
      actor.id,
    );
    if (!rotated) throw new ConflictException('This invite changed meanwhile; reload it');
    try {
      await this.sendEmail(rotated, webAppUrl, token);
    } catch (error) {
      throw this.mailFailure(error);
    }
    return inviteView(rotated);
  }

  /**
   * Creates the account from a valid invite. Malformed, unknown, spent and revoked tokens get the
   * same 400; a link past its expiry gets a 410. The invite is spent before the account is made,
   * so two concurrent accepts can't both succeed; a failure puts it back.
   */
  async accept(input: AcceptInviteInput): Promise<{ user: User }> {
    const parsed = parseInviteToken(input.token);
    const found = parsed ? await this.invites.findWithHash(parsed.inviteId) : null;
    if (!parsed || !found || !inviteSecretMatches(parsed.secret, found.tokenHash)) {
      throw new BadRequestException(INVALID_INVITE);
    }
    const { invite, tokenHash } = found;
    const now = new Date();
    if (invite.status === 'expired') throw new GoneException(EXPIRED_INVITE);
    if (invite.status !== 'pending') throw new BadRequestException(INVALID_INVITE);
    if (isInviteExpired(invite, now)) {
      await this.invites.transition(invite.id, 'pending', 'expired', {}, { expiresAt: { $lte: now } });
      throw new GoneException(EXPIRED_INVITE);
    }
    // Hashed before the claim, so a slow hash can't hold the invite in `accepted` without an account.
    const passwordHash = await this.passwordHasher.hash(input.password);
    const claimed = await this.invites.claim(invite.id, tokenHash, now);
    if (!claimed) throw new BadRequestException(INVALID_INVITE);

    let user: User;
    try {
      await this.usersService.assertProviderLink(claimed.roles, claimed.providerId);
      user = await this.users.create({
        email: claimed.email,
        passwordHash,
        displayName: input.name,
        roles: claimed.roles,
        ...(claimed.providerId && { providerId: claimed.providerId }),
      });
    } catch (error) {
      await this.invites.unclaim(invite.id);
      throw error;
    }
    await this.invites.setAcceptedUser(invite.id, user.id);
    void this.audit.record({
      action: 'invite.accepted',
      actorId: user.id,
      actorRoles: [...user.roles],
      resourceType: 'user_invite',
      resourceId: invite.id,
      meta: { userId: user.id, roles: [...user.roles] },
    });
    return { user };
  }

  /** The invite (404), if this admin may grant its roles (403). */
  private async manageable(actor: User, id: string): Promise<UserInvite> {
    const invite = await this.invites.findById(id);
    if (!invite) throw new NotFoundException('Invite not found');
    await this.authorization.authorize(UserPolicy, 'grant', actor, invite.roles);
    return invite;
  }

  private async assertNoAccount(email: string) {
    if (await this.users.emailTaken(email)) {
      throw new ConflictException('An account with this email already exists');
    }
  }

  private async sendEmail(invite: UserInvite, webAppUrl: string, token: string) {
    const email = renderInviteEmail(inviteLink(webAppUrl, token), this.ttlHours());
    await this.mailer.send({ to: invite.email, subject: email.subject, text: email.text, html: email.html });
  }

  /** The error is logged without the message (it could echo the link and its token). */
  private mailFailure(error: unknown) {
    this.logger.error(`Invite email could not be sent (${(error as Error).name})`);
    return new ServiceUnavailableException('The invitation email could not be sent; try again');
  }

  private webAppUrl(): string {
    const url = this.config.get('WEB_APP_URL', { infer: true });
    if (!url) throw new ServiceUnavailableException('Invites need WEB_APP_URL to build the link');
    return url;
  }

  private ttlHours() {
    return this.config.get('INVITE_TTL_HOURS', { infer: true });
  }
}
