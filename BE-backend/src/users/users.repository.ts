import { ConflictException, Injectable, OnModuleInit } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { isValidObjectId, Model, type QueryFilter } from 'mongoose';
import { UserEntity } from './user.schema.js';
import type { Role, StudentProfile, User, UserStatus } from './user.types.js';

export interface NewUser {
  email: string;
  passwordHash: string;
  displayName: string;
  roles: Role[];
  providerId?: string;
  student?: StudentProfile;
}

export interface UserListQuery {
  limit: number;
  cursor?: string;
  role?: Role;
  status?: UserStatus;
}

type UserRow = UserEntity & { _id: { toString(): string } };

/** The only place that touches the users collection; password hashes never leave it. */
@Injectable()
export class UsersRepository implements OnModuleInit {
  constructor(@InjectModel(UserEntity.name) private readonly users: Model<UserEntity>) {}

  /** autoIndex is off in production: the unique email index must exist regardless. Idempotent. */
  async onModuleInit() {
    await this.users.createIndexes();
  }

  async create(data: NewUser): Promise<User> {
    try {
      const doc = await this.users.create(data);
      return toUser(doc.toObject() as UserRow);
    } catch (error) {
      if (isDuplicateKey(error)) {
        throw new ConflictException('An account with this email already exists');
      }
      throw error;
    }
  }

  async findById(id: string): Promise<User | null> {
    if (!isValidObjectId(id)) return null;
    const row = await this.users.findById(id).lean<UserRow>();
    return row ? toUser(row) : null;
  }

  /** Whether an account (of any status) uses this email. */
  async emailTaken(email: string): Promise<boolean> {
    return (await this.users.exists({ email: normalizeEmail(email) })) !== null;
  }

  /** For sign-in only: the user together with their hash. */
  async findCredentials(
    email: string,
  ): Promise<{ user: User; passwordHash: string } | null> {
    const row = await this.users
      .findOne({ email: normalizeEmail(email) })
      .select('+passwordHash')
      .lean<UserRow>();
    return row ? { user: toUser(row), passwordHash: row.passwordHash } : null;
  }

  async updatePasswordHash(id: string, passwordHash: string) {
    await this.users.updateOne({ _id: id }, { $set: { passwordHash } });
  }

  async touchLastLogin(id: string, at = new Date()) {
    await this.users.updateOne({ _id: id }, { $set: { lastLoginAt: at } });
  }

  async update(
    id: string,
    changes: Partial<Pick<User, 'roles' | 'status' | 'displayName' | 'providerId'>>,
  ): Promise<User | null> {
    if (!isValidObjectId(id)) return null;
    const row = await this.users
      .findByIdAndUpdate(id, { $set: changes }, { new: true, runValidators: true })
      .lean<UserRow>();
    return row ? toUser(row) : null;
  }

  /** Newest first, paged by id: `nextCursor` is null on the last page. */
  async list(query: UserListQuery): Promise<{ items: User[]; nextCursor: string | null }> {
    const filter: QueryFilter<UserEntity> = {};
    if (query.role) filter.roles = query.role;
    if (query.status) filter.status = query.status;
    if (query.cursor && isValidObjectId(query.cursor)) filter._id = { $lt: query.cursor };

    const rows = await this.users
      .find(filter)
      .sort({ _id: -1 })
      .limit(query.limit + 1)
      .lean<UserRow[]>();
    const page = rows.slice(0, query.limit);
    return {
      items: page.map(toUser),
      nextCursor: rows.length > query.limit ? page[page.length - 1]._id.toString() : null,
    };
  }

  /**
   * Ids of active accounts with this role and/or provider: who to notify (a provider's staff,
   * the rights officers). Capped, since notifications fan out to every id.
   */
  async findActiveIds(query: { role?: Role; providerId?: string }, limit = 500): Promise<string[]> {
    const filter: QueryFilter<UserEntity> = { status: 'active' };
    if (query.role) filter.roles = query.role;
    if (query.providerId) filter.providerId = query.providerId;
    const rows = await this.users.find(filter).select('_id').limit(limit).lean<{ _id: { toString(): string } }[]>();
    return rows.map((row) => row._id.toString());
  }

  /** The active student linked to a WhatsApp number (src/whatsapp). */
  async findByWhatsappWaId(waId: string): Promise<User | null> {
    const row = await this.users
      .findOne({ whatsappWaId: waId, status: 'active', roles: 'student' })
      .lean<UserRow>();
    return row ? toUser(row) : null;
  }

  /** The WhatsApp number linked to this account, if any (notifications). */
  async findWhatsappWaId(userId: string): Promise<string | null> {
    if (!isValidObjectId(userId)) return null;
    const row = await this.users.findById(userId).select({ whatsappWaId: 1 }).lean<{ whatsappWaId?: string }>();
    return row?.whatsappWaId ?? null;
  }

  /**
   * Links a WhatsApp number to an account, moving it off any other account first (a number
   * belongs to one account; the newest proof of possession wins). Replaces the account's
   * previous number.
   */
  async linkWhatsappWaId(userId: string, waId: string): Promise<User | null> {
    if (!isValidObjectId(userId)) return null;
    await this.users.updateMany(
      { whatsappWaId: waId, _id: { $ne: userId } },
      { $unset: { whatsappWaId: 1 } },
    );
    const row = await this.users
      .findByIdAndUpdate(userId, { $set: { whatsappWaId: waId } }, { new: true })
      .lean<UserRow>();
    return row ? toUser(row) : null;
  }

  /** Removes the account's WhatsApp number. True when there was one. */
  async unlinkWhatsappWaId(userId: string): Promise<boolean> {
    if (!isValidObjectId(userId)) return false;
    const result = await this.users.updateOne(
      { _id: userId, whatsappWaId: { $exists: true } },
      { $unset: { whatsappWaId: 1 } },
    );
    return result.modifiedCount === 1;
  }

  async countByRole(role: Role): Promise<number> {
    return this.users.countDocuments({ roles: role, status: 'active' });
  }
}

export function normalizeEmail(email: string) {
  return email.trim().toLowerCase();
}

function toUser(row: UserRow): User {
  const user: User = {
    id: row._id.toString(),
    email: row.email,
    displayName: row.displayName,
    roles: [...row.roles],
    status: row.status,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
  if (row.providerId) user.providerId = row.providerId;
  if (row.student) user.student = { ...row.student };
  if (row.lastLoginAt) user.lastLoginAt = row.lastLoginAt;
  return user;
}

function isDuplicateKey(error: unknown) {
  return (
    typeof error === 'object' && error !== null && (error as { code?: number }).code === 11000
  );
}
