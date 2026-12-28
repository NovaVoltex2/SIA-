import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { UserInviteEntity, UserInviteSchema } from './invite.schema.js';
import { AdminInvitesController, InvitesController } from './invites.controller.js';
import { InvitesRepository } from './invites.repository.js';
import { InvitesService } from './invites.service.js';
import { UserPolicy } from './users.policy.js';
import { UsersModule } from './users.module.js';

/**
 * Staff invites by email (`user_invites`). Separate from UsersModule, which many modules (and
 * the worker) import: this one needs the global `Mailer` and is loaded by the API only.
 */
@Module({
  imports: [
    MongooseModule.forFeature([{ name: UserInviteEntity.name, schema: UserInviteSchema }]),
    UsersModule,
  ],
  controllers: [AdminInvitesController, InvitesController],
  providers: [InvitesRepository, InvitesService, UserPolicy],
})
export class InvitesModule {}
