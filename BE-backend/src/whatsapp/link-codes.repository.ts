import { Injectable, OnModuleInit } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { WhatsAppLinkCodeEntity, WhatsAppLinkFailureEntity } from './whatsapp.schema.js';

/** `whatsapp_link_codes` and `whatsapp_link_failures`. Codes are stored as keyed hashes only. */
@Injectable()
export class LinkCodesRepository implements OnModuleInit {
  constructor(
    @InjectModel(WhatsAppLinkCodeEntity.name) private readonly codes: Model<WhatsAppLinkCodeEntity>,
    @InjectModel(WhatsAppLinkFailureEntity.name) private readonly failures: Model<WhatsAppLinkFailureEntity>,
  ) {}

  /** The unique hash index and the TTL indexes must exist even with autoIndex off. */
  async onModuleInit() {
    await Promise.all([this.codes.createIndexes(), this.failures.createIndexes()]);
  }

  /**
   * Replaces the user's previous codes with this one. False if another live code has the same
   * hash (a collision between two users' codes): the caller draws a new code.
   */
  async replace(userId: string, codeHash: string, expiresAt: Date): Promise<boolean> {
    await this.codes.deleteMany({ userId });
    try {
      await this.codes.create({ userId, codeHash, expiresAt });
      return true;
    } catch (error) {
      if ((error as { code?: number }).code === 11000) {
        // The colliding code may just be expired and not yet removed by the TTL monitor.
        const removed = await this.codes.deleteOne({ codeHash, expiresAt: { $lte: new Date() } });
        if (removed.deletedCount === 1) return this.replace(userId, codeHash, expiresAt);
        return false;
      }
      throw error;
    }
  }

  /**
   * Spends a live code: deletes it and returns its user, atomically, so a code works once even
   * if two messages race. Expired codes are refused even before the TTL monitor removes them.
   */
  async consume(codeHash: string, now = new Date()): Promise<string | null> {
    const row = await this.codes
      .findOneAndDelete({ codeHash, expiresAt: { $gt: now } })
      .lean<{ userId: string }>();
    return row?.userId ?? null;
  }

  async recordFailure(waId: string, expiresAt: Date): Promise<void> {
    await this.failures.create({ waId, expiresAt });
  }

  async countFailures(waId: string, now = new Date()): Promise<number> {
    return this.failures.countDocuments({ waId, expiresAt: { $gt: now } });
  }
}
