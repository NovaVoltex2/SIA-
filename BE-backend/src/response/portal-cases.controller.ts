import { Body, Controller, Get, HttpCode, Param, Patch, Post, Query } from '@nestjs/common';
import { Can } from '@nestjs/authorization';
import {
  ApiBearerAuth,
  ApiConflictResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { objectId } from '../users/users.schemas.js';
import { PortalCasesService } from './portal-cases.service.js';
import { ResponsePolicy } from './response.policy.js';
import {
  caseNoteSchema,
  messageSchema,
  portalReferralsQuerySchema,
  portalStatusSchema,
  redirectSchema,
  requestInfoSchema,
  requestRef,
  requiredNoteSchema,
  type CaseNoteInput,
  type MessageInput,
  type PortalReferralsQuery,
  type PortalStatusInput,
  type RedirectInput,
  type RequestInfoInput,
  type RequiredNoteInput,
} from './response.schemas.js';
import { Audited } from '../audit/audited.decorator.js';

@ApiTags('portal: referrals')
@ApiBearerAuth()
@ApiForbiddenResponse({ description: 'Not staff of a provider' })
@ApiNotFoundResponse({ description: 'No such referral or case for your provider' })
@ApiConflictResponse({ description: 'Not possible in the current status' })
@Can(ResponsePolicy, 'portal')
@Controller('portal')
export class PortalCasesController {
  constructor(private readonly cases: PortalCasesService) {}

  @ApiOperation({ summary: 'List referrals sent to your provider', description: 'Newest first.' })
  @Get('referrals')
  @Audited('referral.listed', { resourceType: 'referral' })
  list(@Query({ schema: portalReferralsQuerySchema }) query: PortalReferralsQuery) {
    return this.cases.list(query);
  }

  @ApiOperation({ summary: 'Get a referral' })
  @Get('referrals/:id')
  @Audited('referral.viewed', { resourceType: 'referral', idParam: 'id' })
  get(@Param('id', { schema: objectId }) id: string) {
    return this.cases.get(id);
  }

  @ApiOperation({
    summary: 'Accept a referral',
    description: 'Takes the case: the request moves to `in_progress`, assigned to your provider.',
  })
  @Post('referrals/:id/accept')
  @HttpCode(200)
  accept(@Param('id', { schema: objectId }) id: string) {
    return this.cases.accept(id);
  }

  @ApiOperation({
    summary: 'Ask the student for information',
    description: 'Sent as a message; their reply puts the referral back to `sent`.',
  })
  @Post('referrals/:id/request-info')
  @HttpCode(200)
  requestInfo(
    @Param('id', { schema: objectId }) id: string,
    @Body({ schema: requestInfoSchema }) body: RequestInfoInput,
  ) {
    return this.cases.requestInfo(id, body.message);
  }

  @ApiOperation({
    summary: 'Redirect a referral to another provider',
    description: 'The student must consent again before the new provider sees the case.',
  })
  @Post('referrals/:id/redirect')
  @HttpCode(200)
  redirect(
    @Param('id', { schema: objectId }) id: string,
    @Body({ schema: redirectSchema }) body: RedirectInput,
  ) {
    return this.cases.redirect(id, body);
  }

  @ApiOperation({ summary: 'Decline a referral', description: 'The request goes back to triage. A note is required.' })
  @Post('referrals/:id/decline')
  @HttpCode(200)
  decline(
    @Param('id', { schema: objectId }) id: string,
    @Body({ schema: requiredNoteSchema }) body: RequiredNoteInput,
  ) {
    return this.cases.decline(id, body.note);
  }

  @ApiOperation({ summary: 'Read the messages with the student' })
  @Get('referrals/:id/messages')
  @Audited('referral.messages_viewed', { resourceType: 'referral', idParam: 'id' })
  messages(@Param('id', { schema: objectId }) id: string) {
    return this.cases.messages(id);
  }

  @ApiOperation({ summary: 'Send a message to the student' })
  @Post('referrals/:id/messages')
  postMessage(
    @Param('id', { schema: objectId }) id: string,
    @Body({ schema: messageSchema }) body: MessageInput,
  ) {
    return this.cases.postMessage(id, body);
  }

  @ApiOperation({
    summary: 'Resolve or reopen a case',
    description: '`resolved` when done, or back to `in_progress` to reopen.',
  })
  @Patch('requests/:ref/status')
  setStatus(
    @Param('ref', { schema: requestRef }) ref: string,
    @Body({ schema: portalStatusSchema }) body: PortalStatusInput,
  ) {
    return this.cases.setStatus(ref, body);
  }

  @ApiOperation({ summary: "Read your provider's case notes", description: "Other providers' notes are not shown." })
  @Get('requests/:ref/notes')
  @Audited('case_note.listed', { resourceType: 'assistance_request', idParam: 'ref' })
  notes(@Param('ref', { schema: requestRef }) ref: string) {
    return this.cases.notes(ref);
  }

  @ApiOperation({
    summary: 'Add a case note',
    description: 'For the provider handling the case. Not shown to the student.',
  })
  @Post('requests/:ref/notes')
  addNote(
    @Param('ref', { schema: requestRef }) ref: string,
    @Body({ schema: caseNoteSchema }) body: CaseNoteInput,
  ) {
    return this.cases.addNote(ref, body);
  }
}
