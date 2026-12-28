import { Injectable, OnModuleInit } from '@nestjs/common';
import { InjectConnection } from '@nestjs/mongoose';
import type { Connection } from 'mongoose';

/** How long a handled message id is remembered: longer than SQS keeps a message (4 days by default). */
export const PROCESSED_TTL_SECONDS = 7 * 24 * 60 * 60;

interface ProcessedMessage {
  _id: string;
  type: string;
  queue: string;
  at: Date;
}

/**
 * Ids of messages whose handler succeeded (`processed_messages`, expired by a TTL index).
 * SQS delivers at least once: a message deleted late, or sent twice with the same `dedupeId`,
 * comes back, and its id here makes the consumer skip it.
 *
 * It narrows duplicates, it doesn't remove them: two copies handled at the same moment both
 * run. Handlers must still be idempotent (the notification handler claims its row first).
 */
@Injectable()
export class ProcessedMessagesStore implements OnModuleInit {
  constructor(@InjectConnection() private readonly connection: Connection) {}

  private get collection() {
    return this.connection.collection<ProcessedMessage>('processed_messages');
  }

  async onModuleInit() {
    await this.collection.createIndex({ at: 1 }, { expireAfterSeconds: PROCESSED_TTL_SECONDS });
  }

  async has(id: string): Promise<boolean> {
    return (await this.collection.countDocuments({ _id: id }, { limit: 1 })) > 0;
  }

  async add(id: string, type: string, queue: string): Promise<void> {
    await this.collection.updateOne(
      { _id: id },
      { $setOnInsert: { type, queue, at: new Date() } },
      { upsert: true },
    );
  }
}
