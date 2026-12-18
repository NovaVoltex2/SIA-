import { Injectable } from '@nestjs/common';
import { OnOneInstance, WithoutOverlapping } from '@nestjs/locks';
import { Interval } from '@nestjs/schedule';
import { NotificationsService } from './notifications.service.js';

/**
 * Every minute, on one worker instance at a time (`@nestjs/locks` on MongoDB), re-enqueues
 * pending email/SMS rows that no worker handled (lost or failed SQS sends) and rows whose
 * quiet hours are over. Provided by WorkerModule only, which imports ScheduleModule and
 * DistributedLocksModule.
 */
@Injectable()
export class NotificationsSweeper {
  constructor(private readonly notifications: NotificationsService) {}

  @Interval(60_000)
  @OnOneInstance({ key: 'notifications:sweeper' })
  @WithoutOverlapping()
  async sweep() {
    await this.notifications.sweep();
  }
}
