import { ConflictException, Injectable, OnModuleInit } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { isValidObjectId, Model, Types, type QueryFilter } from 'mongoose';
import { UserInviteEntity } from './invite.schema.js';
import type { InviteStatus, UserInvite } from './invite.types.js';
import type { Role } from './user.types.js';

export interface NewInvite {
  /** Chosen before insert, since the token embeds it. */
  id: string;
  email: string;
  roles: Role[];
  providerId?: string;
  invitedBy: string;
  tokenHash: string;
  expiresAt: Date;
}

type InviteRow = UserInviteEntity & { _id: { toString(): string } };

/** The `user_invites` collection. Token hashes leave it only through `findWithHash`. */
@Injectable()
export class InvitesRepository implements OnModuleInit {
  constructor(@InjectModel(UserInviteEntity.name) private readonly invites: Model<UserInviteEntity>) {}

  /** The unique pending-per-email index must exist even with autoIndex off. */
  async onModuleInit() {
    await this.invites.createIndexes();
  }

  /** A second pending invite for the same email: 409. */
  async create(data: NewInvite): Promise<UserInvite> {
    const { id, ...rest } = data;
    try {
      const doc = await this.invites.create({ _id: new Types.ObjectId(id), ...rest, status: 'pending' });
      return toInvite(doc.toObject() as InviteRow);
    } catch (error) {
      if ((error as { code?: number }).code === 11000) {
        throw new ConflictException('A pending invite already exists for this email; resend or revoke it');
      }
      throw error;
    }
  }

  async findById(id: string): Promise<UserInvite | null> {
    if (!isValidObjectId(id)) return null;
    const row = await this.invites.findById(id).lean<InviteRow>();
    return row ? toInvite(row) : null;
  }

  /** For accepting only: the invite together with its token hash. */
  async findWithHash(id: string): Promise<{ invite: UserInvite; tokenHash: string } | null> {
    if (!isValidObjectId(id)) return null;
    const row = await this.invites.findById(id).select('+tokenHash').lean<InviteRow>();
    return row ? { invite: toInvite(row), tokenHash: row.tokenHash } : null;
  }

  /** Pending invites, newest first, paged by id. */
  async listPending(query: { limit: number; cursor?: string }) {
    const filter: QueryFilter<UserInviteEntity> = { status: 'pending' };
    if (query.cursor && isValidObjectId(query.cursor)) filter._id = { $lt: query.cursor };
    const rows = await this.invites
      .find(filter)
      .sort({ _id: -1 })
      .limit(query.limit + 1)
      .lean<InviteRow[]>();
    const page = rows.slice(0, query.limit);
    return {
      items: page.map(toInvite),
      nextCursor: rows.length > query.limit ? page[page.length - 1]._id.toString() : null,
    };
  }

  /** Marks this email's pending invites whose link ran out as `expired`, freeing the email. */
  async expireLapsed(email: string, now = new Date()) {
    await this.invites.updateMany(
      { email, status: 'pending', expiresAt: { $lte: now } },
      { $set: { status: 'expired' } },
    );
  }

  /**
   * Moves the invite only if it is still in `from` (and matches `where`): of two concurrent
   * changes one wins, the other gets null.
   */
  async transition(
    id: string,
    from: InviteStatus,
    to: InviteStatus,
    set: Partial<Pick<UserInviteEntity, 'acceptedAt' | 'revokedAt' | 'revokedBy'>> = {},
    where: QueryFilter<UserInviteEntity> = {},
  ): Promise<UserInvite | null> {
    if (!isValidObjectId(id)) return null;
    const row = await this.invites
      .findOneAndUpdate({ ...where, _id: id, status: from }, { $set: { status: to, ...set } }, { returnDocument: 'after' })
      .lean<InviteRow>();
    return row ? toInvite(row) : null;
  }

  /**
   * Accepting: spends a pending, unexpired invite whose hash is still `tokenHash` (a resend in
   * between changes it). Single use: a second call gets null.
   */
  claim(id: string, tokenHash: string, now = new Date()) {
    return this.transition(id, 'pending', 'accepted', { acceptedAt: now }, { tokenHash, expiresAt: { $gt: now } });
  }

  /** Undoes a claim whose account couldn't be created. */
  async unclaim(id: string) {
    await this.invites.updateOne(
      { _id: id, status: 'accepted', acceptedUserId: { $exists: false } },
      { $set: { status: 'pending' }, $unset: { acceptedAt: 1 } },
    );
  }

  async setAcceptedUser(id: string, userId: string) {
    await this.invites.updateOne({ _id: id, status: 'accepted' }, { $set: { acceptedUserId: userId } });
  }

  /** Resending: a new token hash and expiry, only while pending. The old token stops working. */
  async rotateToken(id: string, tokenHash: string, expiresAt: Date, invitedBy: string, now = new Date()) {
    if (!isValidObjectId(id)) return null;
    const row = await this.invites
      .findOneAndUpdate(
        { _id: id, status: 'pending' },
        { $set: { tokenHash, expiresAt, invitedBy, resentAt: now } },
        { returnDocument: 'after' },
      )
      .lean<InviteRow>();
    return row ? toInvite(row) : null;
  }
}

function toInvite(row: InviteRow): UserInvite {
  const invite: UserInvite = {
    id: row._id.toString(),
    email: row.email,
    roles: [...row.roles],
    invitedBy: row.invitedBy,
    status: row.status,
    expiresAt: row.expiresAt,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
  if (row.providerId) invite.providerId = row.providerId;
  if (row.resentAt) invite.resentAt = row.resentAt;
  if (row.acceptedAt) invite.acceptedAt = row.acceptedAt;
  if (row.acceptedUserId) invite.acceptedUserId = row.acceptedUserId;
  if (row.revokedAt) invite.revokedAt = row.revokedAt;
  if (row.revokedBy) invite.revokedBy = row.revokedBy;
  return invite;
}
