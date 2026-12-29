import { Injectable, OnModuleInit } from '@nestjs/common';
import {
  AuthenticationStorage,
  type EmailTokenPurpose,
  type EmailTokenRecord,
  type EmailTokenStore,
} from '@nestjs/authentication';
import { InjectConnection } from '@nestjs/mongoose';
import type { Collection, Connection } from 'mongoose';

/** `_id` is the SHA-256 of the token. The token itself exists only in the email. */
type EmailTokenDoc = Omit<EmailTokenRecord, 'id'> & { _id: string };

/**
 * Password reset links in MongoDB for @nestjs/authentication. Checked against the package's
 * contract suite (test/mongo-email-token.store.e2e-spec.ts). Expired ones go with each save,
 * and through a TTL index.
 */
@Injectable()
export class MongoEmailTokenStore implements EmailTokenStore, OnModuleInit {
  constructor(
    @InjectConnection() private readonly connection: Connection,
    storage: AuthenticationStorage,
  ) {
    // Registered from the constructor, before the registry locks.
    storage.registerSource({ emailTokens: this });
  }

  private get tokens(): Collection<EmailTokenDoc> {
    return this.connection.collection<EmailTokenDoc>('auth_email_tokens');
  }

  async onModuleInit() {
    await Promise.all([
      this.tokens.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }),
      this.tokens.createIndex({ userId: 1, purpose: 1 }),
    ]);
  }

  async saveEmailToken({ id, ...record }: EmailTokenRecord): Promise<void> {
    await this.tokens.insertOne({ _id: id, ...record });
    await this.tokens.deleteMany({ expiresAt: { $lte: record.createdAt } });
  }

  /** One atomic get-and-delete: a link works once however many requests present it. */
  async consumeEmailToken(id: string, purpose: EmailTokenPurpose): Promise<EmailTokenRecord | undefined> {
    const doc = await this.tokens.findOneAndDelete({ _id: id, purpose });
    if (!doc) return undefined;
    const { _id, ...record } = doc;
    return { id: _id, ...record };
  }

  async deleteUserEmailTokens(userId: string, purpose: EmailTokenPurpose): Promise<void> {
    await this.tokens.deleteMany({ userId, purpose });
  }

  /** Links the user could still open. */
  async countOutstanding(userId: string, purpose: EmailTokenPurpose, now = new Date()): Promise<number> {
    return this.tokens.countDocuments({ userId, purpose, expiresAt: { $gt: now } });
  }
}
