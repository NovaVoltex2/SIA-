import { Injectable, OnModuleInit } from '@nestjs/common';
import { AuthenticationStorage, type MfaStore, type TotpRecord } from '@nestjs/authentication';
import { InjectConnection } from '@nestjs/mongoose';
import type { Collection, Connection } from 'mongoose';

interface TotpDoc extends TotpRecord {
  _id: string; // userId
}

interface RecoveryCodesDoc {
  _id: string; // userId
  /** Slow, salted hashes made by MfaService; the codes themselves are never stored. */
  hashes: string[];
}

interface MfaFailureDoc {
  userId: string;
  /** Epoch milliseconds from MfaService's clock. */
  at: number;
  /** Removed by a TTL index once outside the lockout window. */
  expiresAt: Date;
}

/**
 * Second factors in MongoDB for @nestjs/authentication's MfaService. Secrets arrive already
 * encrypted. Checked against the package's contract suite (test/mongo-mfa.store.e2e-spec.ts):
 * claiming a time step, spending a recovery code and saving are single conditional writes, so
 * a code works once however many requests carry it.
 */
@Injectable()
export class MongoMfaStore implements MfaStore, OnModuleInit {
  constructor(
    @InjectConnection() private readonly connection: Connection,
    storage: AuthenticationStorage,
  ) {
    // Registered from the constructor, before the registry locks.
    storage.registerSource({ mfa: this });
  }

  private get totp(): Collection<TotpDoc> {
    return this.connection.collection<TotpDoc>('auth_mfa_totp');
  }

  private get recoveryCodes(): Collection<RecoveryCodesDoc> {
    return this.connection.collection<RecoveryCodesDoc>('auth_mfa_recovery_codes');
  }

  private get failures(): Collection<MfaFailureDoc> {
    return this.connection.collection<MfaFailureDoc>('auth_mfa_failures');
  }

  async onModuleInit() {
    await Promise.all([
      this.failures.createIndex({ userId: 1, at: 1 }),
      this.failures.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }),
    ]);
  }

  async getTotp(userId: string): Promise<TotpRecord | undefined> {
    const doc = await this.totp.findOne({ _id: userId });
    if (!doc) return undefined;
    const { _id, ...record } = doc;
    return record;
  }

  async saveTotp(userId: string, record: TotpRecord | null): Promise<void> {
    if (!record) {
      await this.totp.deleteOne({ _id: userId });
      return;
    }
    const { secret, confirmed, pendingSecret, lastUsedStep } = record;
    await this.totp.updateOne(
      { _id: userId },
      {
        $set: { secret, confirmed, ...(pendingSecret !== undefined && { pendingSecret }) },
        ...(pendingSecret === undefined && { $unset: { pendingSecret: '' } }),
        // $max: a record read before a concurrent claim can't reopen the claimed step.
        ...(lastUsedStep !== undefined && { $max: { lastUsedStep } }),
      },
      { upsert: true },
    );
  }

  async claimTotpStep(userId: string, step: number): Promise<boolean> {
    const result = await this.totp.updateOne(
      { _id: userId, $or: [{ lastUsedStep: { $exists: false } }, { lastUsedStep: { $lt: step } }] },
      { $set: { lastUsedStep: step } },
    );
    return result.modifiedCount === 1;
  }

  async saveRecoveryCodes(userId: string, hashes: string[]): Promise<void> {
    if (!hashes.length) {
      await this.recoveryCodes.deleteOne({ _id: userId });
      return;
    }
    await this.recoveryCodes.updateOne({ _id: userId }, { $set: { hashes } }, { upsert: true });
  }

  async consumeRecoveryCode(userId: string, hash: string): Promise<boolean> {
    const result = await this.recoveryCodes.updateOne({ _id: userId, hashes: hash }, { $pull: { hashes: hash } });
    return result.modifiedCount === 1;
  }

  async countRecoveryCodes(userId: string): Promise<number> {
    return (await this.recoveryCodes.findOne({ _id: userId }))?.hashes.length ?? 0;
  }

  /** Insert first, then count: parallel guesses each see every attempt recorded before them. */
  async recordMfaFailure(userId: string, windowMs: number, now: number): Promise<number> {
    await this.failures.insertOne({ userId, at: now, expiresAt: new Date(Math.max(now, Date.now()) + windowMs) });
    return this.countMfaFailures(userId, windowMs, now);
  }

  async countMfaFailures(userId: string, windowMs: number, now: number): Promise<number> {
    return this.failures.countDocuments({ userId, at: { $gt: now - windowMs } });
  }

  async clearMfaFailures(userId: string): Promise<void> {
    await this.failures.deleteMany({ userId });
  }
}
