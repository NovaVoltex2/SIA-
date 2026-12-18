import { Body, Controller, Get, HttpCode, Param, Patch, Post, Query } from '@nestjs/common';
import { Can } from '@nestjs/authorization';
import {
  ApiBearerAuth,
  ApiConflictResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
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

  /** Referrals sent to your provider, newest first. */
  @Get('referrals')
  @Audited('referral.listed', { resourceType: 'referral' })
  list(@Query({ schema: portalReferralsQuerySchema }) query: PortalReferralsQuery) {
    return this.cases.list(query);
  }

  @Get('referrals/:id')
  @Audited('referral.viewed', { resourceType: 'referral', idParam: 'id' })
  get(@Param('id', { schema: objectId }) id: string) {
    return this.cases.get(id);
  }

  @Post('referrals/:id/accept')
  @HttpCode(200)
  accept(@Param('id', { schema: objectId }) id: string) {
    return this.cases.accept(id);
  }

  @Post('referrals/:id/request-info')
  @HttpCode(200)
  requestInfo(
    @Param('id', { schema: objectId }) id: string,
    @Body({ schema: requestInfoSchema }) body: RequestInfoInput,
  ) {
    return this.cases.requestInfo(id, body.message);
  }

  @Post('referrals/:id/redirect')
  @HttpCode(200)
  redirect(
    @Param('id', { schema: objectId }) id: string,
    @Body({ schema: redirectSchema }) body: RedirectInput,
  ) {
    return this.cases.redirect(id, body);
  }

  @Post('referrals/:id/decline')
  @HttpCode(200)
  decline(
    @Param('id', { schema: objectId }) id: string,
    @Body({ schema: requiredNoteSchema }) body: RequiredNoteInput,
  ) {
    return this.cases.decline(id, body.note);
  }

  @Get('referrals/:id/messages')
  @Audited('referral.messages_viewed', { resourceType: 'referral', idParam: 'id' })
  messages(@Param('id', { schema: objectId }) id: string) {
    return this.cases.messages(id);
  }

  @Post('referrals/:id/messages')
  postMessage(
    @Param('id', { schema: objectId }) id: string,
    @Body({ schema: messageSchema }) body: MessageInput,
  ) {
    return this.cases.postMessage(id, body);
  }

  /** `resolved` when done, or back to `in_progress` to reopen. */
  @Patch('requests/:ref/status')
  setStatus(
    @Param('ref', { schema: requestRef }) ref: string,
    @Body({ schema: portalStatusSchema }) body: PortalStatusInput,
  ) {
    return this.cases.setStatus(ref, body);
  }

  @Get('requests/:ref/notes')
  @Audited('case_note.listed', { resourceType: 'assistance_request', idParam: 'ref' })
  notes(@Param('ref', { schema: requestRef }) ref: string) {
    return this.cases.notes(ref);
  }

  @Post('requests/:ref/notes')
  addNote(
    @Param('ref', { schema: requestRef }) ref: string,
    @Body({ schema: caseNoteSchema }) body: CaseNoteInput,
  ) {
    return this.cases.addNote(ref, body);
  }
}
