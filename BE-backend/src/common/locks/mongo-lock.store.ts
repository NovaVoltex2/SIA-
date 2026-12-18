import { Injectable } from '@nestjs/common';
import { type LockAcquireResult, type LockStore, LocksStorage } from '@nestjs/locks';
import { InjectConnection } from '@nestjs/mongoose';
import type { Connection } from 'mongoose';

interface LockDocument {
  _id: string;
  /** Null once released. */
  owner: string | null;
  expiresAt: Date;
  /** Grows with every acquisition of this key, across releases and expiries (never deleted). */
  fencingToken: number;
  /** Whether the last `acquire` call took it (read back by that call). */
  granted: boolean;
}

/** A live lock: has an owner and hasn't expired by the database's clock (`$$NOW`). */
const live = {
  $and: [{ $ne: [{ $ifNull: ['$owner', null] }, null] }, { $gt: [{ $ifNull: ['$expiresAt', null] }, '$$NOW'] }],
};

/**
 * `@nestjs/locks` store on MongoDB (`locks` collection), so `@OnOneInstance()` jobs and
 * `Locks.withLock()` exclude every instance of the app, not just this process.
 *
 * Expiry uses the server's clock (`$$NOW`), never the instances'. `acquire` is one upsert of
 * the key's document with a pipeline that takes the lock only if it is free or expired: a
 * single-document update is atomic, so of concurrent callers exactly one wins. Documents are
 * never deleted, which keeps each key's fencing token growing.
 */
@Injectable()
export class MongoLockStore implements LockStore {
  constructor(@InjectConnection() private readonly connection: Connection, storage: LocksStorage) {
    storage.registerSource(this);
  }

  private get locks() {
    return this.connection.collection<LockDocument>('locks');
  }

  async acquire(key: string, owner: string, ttl: number): Promise<LockAcquireResult> {
    try {
      // One atomic update of one document: `granted` is decided on the old state, then the
      // other fields change only when it is true.
      const doc = await this.locks.findOneAndUpdate(
        { _id: key },
        [
          { $set: { granted: { $not: [live] } } },
          {
            $set: {
              owner: { $cond: ['$granted', owner, '$owner'] },
              expiresAt: { $cond: ['$granted', { $add: ['$$NOW', ttl] }, '$expiresAt'] },
              fencingToken: {
                $cond: ['$granted', { $add: [{ $ifNull: ['$fencingToken', 0] }, 1] }, '$fencingToken'],
              },
            },
          },
        ],
        { upsert: true, returnDocument: 'after' },
      );
      return doc?.granted ? { acquired: true, fencingToken: doc.fencingToken } : { acquired: false };
    } catch (error) {
      // Two upserts creating the same key: the loser didn't get it.
      if ((error as { code?: number }).code === 11000) return { acquired: false };
      throw error;
    }
  }

  async renew(key: string, owner: string, ttl: number): Promise<boolean> {
    const res = await this.locks.updateOne({ _id: key, owner, $expr: live }, [
      { $set: { expiresAt: { $add: ['$$NOW', ttl] } } },
    ]);
    return res.matchedCount === 1;
  }

  async release(key: string, owner: string): Promise<boolean> {
    const res = await this.locks.updateOne({ _id: key, owner, $expr: live }, { $set: { owner: null } });
    return res.matchedCount === 1;
  }
}
