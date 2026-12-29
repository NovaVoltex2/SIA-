import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Query } from '@nestjs/common';
import { Can } from '@nestjs/authorization';
import {
  ApiBearerAuth,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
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
import { Audited, type AuditedCall } from '../audit/audited.decorator.js';
import { changedFields } from '../audit/audit.types.js';

@ApiTags('admin: users')
@ApiBearerAuth()
@ApiForbiddenResponse({ description: 'Not an admin, or not allowed to change this account' })
@Can(UserPolicy, 'manage')
@Controller('admin/users')
export class AdminUsersController {
  constructor(private readonly users: UsersService) {}

  @ApiOperation({
    summary: 'Create a staff or admin account',
    description: 'Staff or admin account with a temporary password (or invite by email: `POST /admin/invites`).',
  })
  @Post()
  @Audited('user.created', {
    resourceType: 'user',
    idFromResult: 'id',
    meta: ({ body }) => ({ roles: (body as CreateStaffInput).roles }),
  })
  @ApiCreatedResponse({ description: 'The new account' })
  @ApiConflictResponse({ description: 'An account with this email already exists' })
  create(@Body({ schema: createStaffSchema }) body: CreateStaffInput) {
    return this.users.createStaff(body);
  }

  @ApiOperation({ summary: 'List and search accounts' })
  @Get()
  @Audited('user.listed', { resourceType: 'user' })
  @ApiOkResponse({ description: '{ items, nextCursor }, newest first' })
  list(@Query({ schema: listUsersSchema }) query: ListUsersQuery) {
    return this.users.list(query);
  }

  @ApiOperation({ summary: 'Get an account' })
  @Get(':id')
  @Audited('user.viewed', { resourceType: 'user', idParam: 'id' })
  @ApiNotFoundResponse({ description: 'No such user' })
  get(@Param('id', { schema: objectId }) id: string) {
    return this.users.get(id);
  }

  @ApiOperation({
    summary: 'Update an account',
    description: 'Roles, status (disabling signs the user out everywhere), name, provider.',
  })
  @Patch(':id')
  @Audited(userChangeAction, { resourceType: 'user', idParam: 'id', meta: userChangeMeta })
  @ApiNotFoundResponse({ description: 'No such user' })
  update(
    @Param('id', { schema: objectId }) id: string,
    @Body({ schema: updateUserSchema }) body: UpdateUserInput,
  ) {
    return this.users.update(id, body);
  }

  @ApiOperation({
    summary: "Turn off someone's two-step login",
    description: 'Lost phone and recovery codes. Check who is asking first: afterwards the password is enough.',
  })
  @Delete(':id/mfa')
  @HttpCode(204)
  @Audited('user.mfa_reset', { resourceType: 'user', idParam: 'id' })
  @ApiNoContentResponse({ description: 'Two-step login is off, and the account signed out everywhere' })
  @ApiNotFoundResponse({ description: 'No such user' })
  resetMfa(@Param('id', { schema: objectId }) id: string) {
    return this.users.resetMfa(id);
  }
}

/** Role and status changes get their own actions; the values of other fields stay out of the log. */
function userChangeAction({ body }: AuditedCall) {
  const changes = body as UpdateUserInput;
  if (changes.roles) return 'user.role_changed';
  if (changes.status) return 'user.status_changed';
  return 'user.updated';
}

function userChangeMeta({ body }: AuditedCall) {
  const changes = body as UpdateUserInput;
  return {
    fields: changedFields(changes),
    ...(changes.roles && { roles: changes.roles }),
    ...(changes.status && { status: changes.status }),
  };
}
