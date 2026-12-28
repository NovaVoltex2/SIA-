import { type BeforeApplicationShutdown, Injectable, Logger } from '@nestjs/common';
import { defer, filter, finalize, type Observable, Subject } from 'rxjs';
import type { Notification } from './notification.types.js';
import { NotificationsRepository, toNotification } from './notifications.repository.js';

/**
 * Live in-app notifications for the SSE route. One MongoDB change stream per process, opened
 * while at least one client listens, fans new in-app rows out to that user's streams. Rows
 * written by any instance (or the worker) reach the instance holding the connection.
 */
@Injectable()
export class NotificationStream implements BeforeApplicationShutdown {
  private readonly logger = new Logger(NotificationStream.name);
  private readonly inserted = new Subject<Notification>();
  /** Completes every open stream at shutdown, so the HTTP server can close. */
  readonly closing = new Subject<void>();
  private changeStream?: ReturnType<NotificationsRepository['watchInbox']>;
  private listeners = 0;
  private stopped = false;

  constructor(private readonly notifications: NotificationsRepository) {}

  /** New in-app notifications for `userId`, until unsubscribed. */
  forUser(userId: string): Observable<Notification> {
    return defer(() => {
      this.retain();
      return this.inserted.pipe(
        filter((notification) => notification.userId === userId),
        finalize(() => this.release()),
      );
    });
  }

  beforeApplicationShutdown() {
    this.stopped = true;
    this.closing.next();
    this.closing.complete();
    void this.close();
  }

  private retain() {
    if (this.listeners++ === 0) this.open();
  }

  private release() {
    if (--this.listeners === 0) void this.close();
  }

  private open() {
    if (this.stopped || this.changeStream) return;
    const stream = this.notifications.watchInbox();
    this.changeStream = stream;
    stream.on('change', (change) => {
      if (change.operationType === 'insert') this.inserted.next(toNotification(change.fullDocument));
    });
    stream.on('error', (error: Error) => {
      this.logger.error(`Notification change stream failed: ${error.message}`);
      if (this.changeStream === stream) this.changeStream = undefined;
      void stream.close().catch(() => undefined);
      // Reopen while clients are listening.
      setTimeout(() => this.listeners > 0 && this.open(), 2_000).unref();
    });
  }

  private async close() {
    const stream = this.changeStream;
    this.changeStream = undefined;
    await stream?.close().catch(() => undefined);
  }
}
