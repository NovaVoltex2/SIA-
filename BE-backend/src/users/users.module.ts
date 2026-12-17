import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { AdminUsersController } from './admin-users.controller.js';
import { UserEntity, UserSchema } from './user.schema.js';
import { UserPolicy } from './users.policy.js';
import { UsersRepository } from './users.repository.js';
import { UsersService } from './users.service.js';

@Module({
  imports: [MongooseModule.forFeature([{ name: UserEntity.name, schema: UserSchema }])],
  controllers: [AdminUsersController],
  providers: [UsersRepository, UsersService, UserPolicy],
  exports: [UsersRepository],
})
export class UsersModule {}
