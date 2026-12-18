import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { NotificationsModule } from '../notifications/notifications.module.js';
import { ResponseModule } from '../response/response.module.js';
import { UsersModule } from '../users/users.module.js';
import { FollowUpEntity, FollowUpSchema } from './follow-up.schema.js';
import { PortalFollowUpsController, TriageFollowUpsController } from './follow-ups.controller.js';
import { FollowUpsListener } from './follow-ups.listener.js';
import { FollowUpsPolicy } from './follow-ups.policy.js';
import { FollowUpsRepository } from './follow-ups.repository.js';
import { FollowUpsService } from './follow-ups.service.js';

/**
 * Follow-ups: the `follow_ups` collection, the listeners that schedule and cancel automatic
 * ones, staff and portal routes. Imported by the API and the worker (both emit Response
 * events); the executor job (`FollowUpsJob`) is provided by the worker only.
 */
@Module({
  imports: [
    MongooseModule.forFeature([{ name: FollowUpEntity.name, schema: FollowUpSchema }]),
    ResponseModule,
    NotificationsModule,
    UsersModule,
  ],
  controllers: [TriageFollowUpsController, PortalFollowUpsController],
  providers: [FollowUpsRepository, FollowUpsService, FollowUpsListener, FollowUpsPolicy],
  exports: [FollowUpsService],
})
export class FollowUpsModule {}
