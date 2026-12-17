import { Body, Controller, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { Can } from '@nestjs/authorization';
import {
  ApiBearerAuth,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiTags,
} from '@nestjs/swagger';
import {
  createStaffSchema,
  listUsersSchema,
  objectId,
  updateUserSchema,
  type CreateStaffInput,
  type ListUsersQuery,
  type UpdateUserInput,
} from './users.schemas.js';
import { UserPolicy } from './users.policy.js';
import { UsersService } from './users.service.js';

@ApiTags('admin: users')
@ApiBearerAuth()
@ApiForbiddenResponse({ description: 'Not an admin, or not allowed to change this account' })
@Can(UserPolicy, 'manage')
@Controller('admin/users')
export class AdminUsersController {
  constructor(private readonly users: UsersService) {}

  /** Staff or admin account with a temporary password (email invites come with notifications). */
  @Post()
  @ApiCreatedResponse({ description: 'The new account' })
  @ApiConflictResponse({ description: 'An account with this email already exists' })
  create(@Body({ schema: createStaffSchema }) body: CreateStaffInput) {
    return this.users.createStaff(body);
  }

  @Get()
  @ApiOkResponse({ description: '{ items, nextCursor }, newest first' })
  list(@Query({ schema: listUsersSchema }) query: ListUsersQuery) {
    return this.users.list(query);
  }

  @Get(':id')
  @ApiNotFoundResponse({ description: 'No such user' })
  get(@Param('id', { schema: objectId }) id: string) {
    return this.users.get(id);
  }

  /** Roles, status (disabling signs the user out everywhere), name, provider. */
  @Patch(':id')
  @ApiNotFoundResponse({ description: 'No such user' })
  update(
    @Param('id', { schema: objectId }) id: string,
    @Body({ schema: updateUserSchema }) body: UpdateUserInput,
  ) {
    return this.users.update(id, body);
  }
}
