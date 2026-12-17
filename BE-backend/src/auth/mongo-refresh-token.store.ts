import { Injectable, OnModuleInit } from '@nestjs/common';
import {
  AuthenticationStorage,
  type RefreshTokenRecord,
  type RefreshTokenStore,
} from '@nestjs/authentication';
import { InjectConnection } from '@nestjs/mongoose';
import type { Collection, Connection } from 'mongoose';

interface RefreshTokenDoc {
  /** SHA-256 of the token (the record id). The token itself is never stored. */
  _id: string;
  familyId: string;
  userId: string;
  createdAt: Date;
  expiresAt: Date;
  familyExpiresAt: Date;
  usedAt?: Date;
  claims?: Record<string, unknown>;
}

interface FamilyRevocationDoc {
  _id: string; // familyId
  revokedAt: Date;
  /** Removed by a TTL index once the family can no longer be used anyway. */
  expiresAt: Date;
}

/** Kept when no token of the family is left to tell its real expiry (longer than any family). */
const REVOCATION_FALLBACK_MS = 400 * 24 * 60 * 60 * 1000;

/**
 * Refresh tokens in MongoDB for @nestjs/authentication's TokenService.
 * Checked against the package's contract suite (test/mongo-refresh-token.store.e2e-spec.ts).
 * - Expired families disappear through a TTL index on familyExpiresAt.
 * - Revocations live in their own collection, so they also cover tokens saved later.
 */
@Injectable()
export class MongoRefreshTokenStore implements RefreshTokenStore, OnModuleInit {
  constructor(
    @InjectConnection() private readonly connection: Connection,
    storage: AuthenticationStorage,
  ) {
    // Registered from the constructor, before the registry locks.
    storage.registerSource({ refreshTokens: this });
  }

  private get tokens(): Collection<RefreshTokenDoc> {
    return this.connection.collection<RefreshTokenDoc>('auth_refresh_tokens');
  }

  private get revocations(): Collection<FamilyRevocationDoc> {
    return this.connection.collection<FamilyRevocationDoc>('auth_refresh_token_revocations');
  }

  async onModuleInit() {
    await Promise.all([
      this.tokens.createIndex({ familyExpiresAt: 1 }, { expireAfterSeconds: 0 }),
      this.tokens.createIndex({ familyId: 1 }),
      this.tokens.createIndex({ userId: 1 }),
      this.revocations.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }),
    ]);
  }

  async getRefreshToken(id: string): Promise<RefreshTokenRecord | undefined> {
    const doc = await this.tokens.findOne({ _id: id });
    if (!doc) return undefined;
    const record: RefreshTokenRecord = {
      id: doc._id,
      familyId: doc.familyId,
      userId: doc.userId,
      createdAt: doc.createdAt,
      expiresAt: doc.expiresAt,
      familyExpiresAt: doc.familyExpiresAt,
    };
    // Optional fields come back absent, never null.
    if (doc.usedAt) record.usedAt = doc.usedAt;
    if (doc.claims) record.claims = doc.claims;
    return record;
  }

  async saveRefreshToken(record: RefreshTokenRecord): Promise<void> {
    const doc: RefreshTokenDoc = {
      _id: record.id,
      familyId: record.familyId,
      userId: record.userId,
      createdAt: record.createdAt,
      expiresAt: record.expiresAt,
      familyExpiresAt: record.familyExpiresAt,
    };
    if (record.usedAt) doc.usedAt = record.usedAt;
    if (record.claims) doc.claims = record.claims;
    await this.tokens.insertOne(doc);
  }

  /** One conditional write: of concurrent calls, exactly one matches `usedAt: null`. */
  async markRefreshTokenUsed(id: string, at: Date): Promise<boolean> {
    const result = await this.tokens.updateOne(
      { _id: id, usedAt: { $exists: false } },
      { $set: { usedAt: at } },
    );
    return result.modifiedCount === 1;
  }

  async revokeRefreshTokenFamily(familyId: string): Promise<void> {
    const sample = await this.tokens.findOne(
      { familyId },
      { projection: { familyExpiresAt: 1 }, sort: { familyExpiresAt: -1 } },
    );
    await this.revoke([familyId], sample?.familyExpiresAt);
  }

  async isRefreshTokenFamilyRevoked(familyId: string): Promise<boolean> {
    return (await this.revocations.countDocuments({ _id: familyId }, { limit: 1 })) > 0;
  }

  /** Every family the user has tokens in now; families started later stay valid. */
  async revokeUserRefreshTokens(userId: string): Promise<void> {
    const families = await this.tokens
      .aggregate<{ _id: string; familyExpiresAt: Date }>([
        { $match: { userId } },
        { $group: { _id: '$familyId', familyExpiresAt: { $max: '$familyExpiresAt' } } },
      ])
      .toArray();
    await Promise.all(
      families.map((family) => this.revoke([family._id], family.familyExpiresAt)),
    );
  }

  private async revoke(familyIds: string[], familyExpiresAt?: Date) {
    const now = new Date();
    const expiresAt = familyExpiresAt ?? new Date(now.getTime() + REVOCATION_FALLBACK_MS);
    await Promise.all(
      familyIds.map((familyId) =>
        // Upsert: idempotent, and the first revocation time is kept.
        this.revocations.updateOne(
          { _id: familyId },
          { $setOnInsert: { revokedAt: now }, $max: { expiresAt } },
          { upsert: true },
        ),
      ),
    );
  }
}
