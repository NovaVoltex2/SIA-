import { Body, Controller, Get, HttpCode, Param, Post, Query } from '@nestjs/common';
import { Can } from '@nestjs/authorization';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiTags,
} from '@nestjs/swagger';
import { objectId } from '../users/users.schemas.js';
import { ResponsePolicy } from './response.policy.js';
import {
  consentSchema,
  createRequestSchema,
  messageSchema,
  noteOnlySchema,
  requestRef,
  studentRequestsQuerySchema,
  type ConsentInput,
  type CreateRequestInput,
  type MessageInput,
  type NoteOnlyInput,
  type StudentRequestsQuery,
} from './response.schemas.js';
import { StudentRequestsService } from './student-requests.service.js';
import { Audited } from '../audit/audited.decorator.js';

@ApiTags('requests (student)')
@ApiBearerAuth()
@ApiForbiddenResponse({ description: 'Not a student' })
@ApiNotFoundResponse({ description: 'No such request of yours' })
@ApiConflictResponse({ description: 'Not possible in the current status' })
@Can(ResponsePolicy, 'submit')
@Controller('requests')
export class StudentRequestsController {
  constructor(private readonly requests: StudentRequestsService) {}

  /**
   * Asks for help. Optionally names a provider from the directory, and consents to share with
   * it in the same call; otherwise triage proposes one and asks for consent later.
   */
  @Post()
  @ApiCreatedResponse({ description: 'The request, with its reference (SIA-YYYY-NNNNNN)' })
  @ApiBadRequestResponse({ description: 'Unknown category, or a provider not taking referrals' })
  create(@Body({ schema: createRequestSchema }) body: CreateRequestInput) {
    return this.requests.create(body);
  }

  @Get()
  list(@Query({ schema: studentRequestsQuerySchema }) query: StudentRequestsQuery) {
    return this.requests.list(query);
  }

  @Get(':ref')
  @Audited('request.viewed', { resourceType: 'assistance_request', idParam: 'ref' })
  get(@Param('ref', { schema: requestRef }) ref: string) {
    return this.requests.get(ref);
  }

  @Post(':ref/withdraw')
  @HttpCode(200)
  withdraw(
    @Param('ref', { schema: requestRef }) ref: string,
    @Body({ schema: noteOnlySchema }) body: NoteOnlyInput,
  ) {
    return this.requests.withdraw(ref, body.note);
  }

  /** Confirms a resolved request is done. */
  @Post(':ref/close')
  @HttpCode(200)
  close(
    @Param('ref', { schema: requestRef }) ref: string,
    @Body({ schema: noteOnlySchema }) body: NoteOnlyInput,
  ) {
    return this.requests.close(ref, body.note);
  }

  /** Consents to share with the proposed provider: `share_summary` is required. */
  @Post(':ref/referrals/:referralId/consent')
  @HttpCode(200)
  consent(
    @Param('ref', { schema: requestRef }) ref: string,
    @Param('referralId', { schema: objectId }) referralId: string,
    @Body({ schema: consentSchema }) body: ConsentInput,
  ) {
    return this.requests.consent(ref, referralId, body);
  }

  @Post(':ref/referrals/:referralId/decline-consent')
  @HttpCode(200)
  declineConsent(
    @Param('ref', { schema: requestRef }) ref: string,
    @Param('referralId', { schema: objectId }) referralId: string,
  ) {
    return this.requests.declineConsent(ref, referralId);
  }

  @Post(':ref/consents/:consentId/revoke')
  @HttpCode(200)
  revokeConsent(
    @Param('ref', { schema: requestRef }) ref: string,
    @Param('consentId', { schema: objectId }) consentId: string,
  ) {
    return this.requests.revokeConsent(ref, consentId);
  }

  @Get(':ref/referrals/:referralId/messages')
  @Audited('referral.messages_viewed', { resourceType: 'referral', idParam: 'referralId' })
  messages(
    @Param('ref', { schema: requestRef }) ref: string,
    @Param('referralId', { schema: objectId }) referralId: string,
  ) {
    return this.requests.messages(ref, referralId);
  }

  @Post(':ref/referrals/:referralId/messages')
  postMessage(
    @Param('ref', { schema: requestRef }) ref: string,
    @Param('referralId', { schema: objectId }) referralId: string,
    @Body({ schema: messageSchema }) body: MessageInput,
  ) {
    return this.requests.postMessage(ref, referralId, body);
  }
}
