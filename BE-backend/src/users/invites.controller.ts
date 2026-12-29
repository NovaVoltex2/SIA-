import { Body, Controller, Delete, Get, HttpCode, Param, Post, Query } from '@nestjs/common';
import { Public } from '@nestjs/authentication';
import { Can } from '@nestjs/authorization';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiGoneResponse,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiServiceUnavailableResponse,
  ApiTags,
  ApiTooManyRequestsResponse,
} from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { Audited } from '../audit/audited.decorator.js';
import { AUTH_THROTTLE } from '../auth/auth.throttle.js';
import { InvitesService } from './invites.service.js';
import { UserPolicy } from './users.policy.js';
import {
  acceptInviteSchema,
  createInviteSchema,
  listInvitesSchema,
  objectId,
  type AcceptInviteInput,
  type CreateInviteInput,
  type ListInvitesQuery,
} from './users.schemas.js';

@ApiTags('admin: invites')
@ApiBearerAuth()
@ApiForbiddenResponse({ description: 'Not an admin, or not allowed to grant these roles' })
@Can(UserPolicy, 'manage')
@Controller('admin/invites')
export class AdminInvitesController {
  constructor(private readonly invites: InvitesService) {}

  @ApiOperation({
    summary: 'Invite a staff member by email',
    description: 'Emails a single-use link (`WEB_APP_URL/invite/accept?token=…`, `INVITE_TTL_HOURS`).',
  })
  @Post()
  @Audited('invite.created', {
    resourceType: 'user_invite',
    idFromResult: 'id',
    meta: ({ body }) => ({ roles: (body as CreateInviteInput).roles }),
  })
  @ApiCreatedResponse({ description: 'The pending invite (never the token)' })
  @ApiBadRequestResponse({ description: 'Invalid body, or a provider role without an active providerId' })
  @ApiConflictResponse({ description: 'An account or a pending invite already exists for this email' })
  @ApiServiceUnavailableResponse({ description: 'WEB_APP_URL unset, or the email could not be sent' })
  create(@Body({ schema: createInviteSchema }) body: CreateInviteInput) {
    return this.invites.create(body);
  }

  @ApiOperation({ summary: 'List pending invites' })
  @Get()
  @Audited('invite.listed', { resourceType: 'user_invite' })
  @ApiOkResponse({ description: '{ items, nextCursor }: pending invites, newest first' })
  list(@Query({ schema: listInvitesSchema }) query: ListInvitesQuery) {
    return this.invites.listPending(query);
  }

  @ApiOperation({ summary: 'Revoke an invite', description: 'Its link stops working.' })
  @Delete(':id')
  @HttpCode(204)
  @Audited('invite.revoked', { resourceType: 'user_invite', idParam: 'id' })
  @ApiNoContentResponse({ description: 'The link no longer works' })
  @ApiNotFoundResponse({ description: 'No such invite' })
  @ApiConflictResponse({ description: 'The invite is no longer pending' })
  async revoke(@Param('id', { schema: objectId }) id: string) {
    await this.invites.revoke(id);
  }

  @ApiOperation({
    summary: 'Send an invite again',
    description: 'A new link (and expiry); the previous one stops working.',
  })
  @Post(':id/resend')
  @HttpCode(200)
  @Audited('invite.resent', { resourceType: 'user_invite', idParam: 'id' })
  @ApiOkResponse({ description: 'The invite with its new expiry' })
  @ApiNotFoundResponse({ description: 'No such invite' })
  @ApiConflictResponse({ description: 'Not pending, or an account now exists for this email' })
  resend(@Param('id', { schema: objectId }) id: string) {
    return this.invites.resend(id);
  }
}

@ApiTags('invites')
@ApiTooManyRequestsResponse({ description: 'Too many attempts; see Retry-After' })
@Controller('invites')
export class InvitesController {
  constructor(private readonly invites: InvitesService) {}

  @Public()
  @Throttle(AUTH_THROTTLE)
  @ApiOperation({
    summary: 'Accept an invite and create the account',
    description: 'Creates the invited account; then sign in with `POST /auth/sign-in`.',
  })
  @Post('accept')
  @ApiCreatedResponse({ description: '{ user }' })
  @ApiBadRequestResponse({ description: 'Invalid body, or a link that is not valid (unknown, used or revoked)' })
  @ApiGoneResponse({ description: 'The link has expired' })
  @ApiConflictResponse({ description: 'An account with this email already exists' })
  accept(@Body({ schema: acceptInviteSchema }) body: AcceptInviteInput) {
    return this.invites.accept(body);
  }
}
