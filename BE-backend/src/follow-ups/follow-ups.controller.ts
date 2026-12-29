import { Body, Controller, Delete, Get, HttpCode, Param, Post } from '@nestjs/common';
import { Can } from '@nestjs/authorization';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { Audited } from '../audit/audited.decorator.js';
import { requestRef } from '../response/response.schemas.js';
import { objectId } from '../users/users.schemas.js';
import { FollowUpsPolicy } from './follow-ups.policy.js';
import { createFollowUpSchema, type CreateFollowUpInput } from './follow-ups.schemas.js';
import { FollowUpsService } from './follow-ups.service.js';

/** A case's follow-ups, for admins and rights officers. */
@ApiTags('triage')
@ApiBearerAuth()
@ApiForbiddenResponse({ description: 'Not an admin or rights officer' })
@ApiNotFoundResponse({ description: 'No such request or follow-up' })
@Can(FollowUpsPolicy, 'manage')
@Controller('triage/requests/:ref/follow-ups')
export class TriageFollowUpsController {
  constructor(private readonly followUps: FollowUpsService) {}

  @ApiOperation({
    summary: "List a request's follow-ups",
    description: 'Every follow-up of the request (automatic and custom), soonest first.',
  })
  @Get()
  @Audited('follow_up.listed', { resourceType: 'assistance_request', idParam: 'ref' })
  list(@Param('ref', { schema: requestRef }) ref: string) {
    return this.followUps.listForTriage(ref);
  }

  @ApiOperation({
    summary: 'Schedule a follow-up',
    description: 'A custom check-in with the student or the provider that has the case.',
  })
  @Post()
  @ApiCreatedResponse({ description: 'The scheduled follow-up' })
  @ApiBadRequestResponse({ description: 'dueAt in the past or more than 90 days ahead' })
  @ApiConflictResponse({ description: 'Request finished, or no provider has the case' })
  create(
    @Param('ref', { schema: requestRef }) ref: string,
    @Body({ schema: createFollowUpSchema }) body: CreateFollowUpInput,
  ) {
    return this.followUps.createCustom(ref, body);
  }

  @ApiOperation({ summary: 'Cancel a follow-up', description: 'Cancels a follow-up that is still scheduled.' })
  @Delete(':id')
  @HttpCode(204)
  @ApiNoContentResponse({ description: 'Cancelled' })
  @ApiConflictResponse({ description: 'No longer scheduled' })
  cancel(
    @Param('ref', { schema: requestRef }) ref: string,
    @Param('id', { schema: objectId }) id: string,
  ) {
    return this.followUps.cancelByStaff(ref, id);
  }
}

/** The follow-ups of your provider's referral on a case you can see. */
@ApiTags('portal: referrals')
@ApiBearerAuth()
@ApiForbiddenResponse({ description: 'Not staff of a provider' })
@ApiNotFoundResponse({ description: 'No such case for your provider' })
@Can(FollowUpsPolicy, 'portal')
@Controller('portal/requests/:ref/follow-ups')
export class PortalFollowUpsController {
  constructor(private readonly followUps: FollowUpsService) {}

  @ApiOperation({ summary: "List the follow-ups of your provider's case" })
  @Get()
  @Audited('follow_up.listed', { resourceType: 'assistance_request', idParam: 'ref' })
  list(@Param('ref', { schema: requestRef }) ref: string) {
    return this.followUps.listForProvider(ref);
  }
}
