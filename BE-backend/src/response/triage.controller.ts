import { Body, Controller, Get, HttpCode, Param, Post, Query } from '@nestjs/common';
import { Can } from '@nestjs/authorization';
import {
  ApiBearerAuth,
  ApiConflictResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiTags,
} from '@nestjs/swagger';
import { ResponsePolicy } from './response.policy.js';
import {
  referSchema,
  requestRef,
  requiredNoteSchema,
  triageQuerySchema,
  triageSchema,
  type ReferInput,
  type RequiredNoteInput,
  type TriageInput,
  type TriageQuery,
} from './response.schemas.js';
import { TriageService } from './triage.service.js';
import { Audited } from '../audit/audited.decorator.js';

@ApiTags('triage')
@ApiBearerAuth()
@ApiForbiddenResponse({ description: 'Not an admin or rights officer' })
@ApiNotFoundResponse({ description: 'No such request' })
@ApiConflictResponse({ description: 'Not possible in the current status' })
@Can(ResponsePolicy, 'triage')
@Controller('triage/requests')
export class TriageController {
  constructor(private readonly triage: TriageService) {}

  @Get()
  @Audited('request.listed', { resourceType: 'assistance_request' })
  list(@Query({ schema: triageQuerySchema }) query: TriageQuery) {
    return this.triage.list(query);
  }

  @Get(':ref')
  @Audited('request.viewed', { resourceType: 'assistance_request', idParam: 'ref' })
  get(@Param('ref', { schema: requestRef }) ref: string) {
    return this.triage.get(ref);
  }

  @Post(':ref/triage')
  @HttpCode(200)
  triageRequest(
    @Param('ref', { schema: requestRef }) ref: string,
    @Body({ schema: triageSchema }) body: TriageInput,
  ) {
    return this.triage.triage(ref, body);
  }

  /** Proposes a provider; the student consents before the provider sees anything. */
  @Post(':ref/referrals')
  @HttpCode(200)
  refer(
    @Param('ref', { schema: requestRef }) ref: string,
    @Body({ schema: referSchema }) body: ReferInput,
  ) {
    return this.triage.refer(ref, body);
  }

  @Post(':ref/escalate')
  @HttpCode(200)
  escalate(
    @Param('ref', { schema: requestRef }) ref: string,
    @Body({ schema: requiredNoteSchema }) body: RequiredNoteInput,
  ) {
    return this.triage.escalate(ref, body.note);
  }

  @Post(':ref/close')
  @HttpCode(200)
  close(
    @Param('ref', { schema: requestRef }) ref: string,
    @Body({ schema: requiredNoteSchema }) body: RequiredNoteInput,
  ) {
    return this.triage.close(ref, body.note);
  }

  /** Every provider's case notes: rights officers only (403 for admins). */
  @Get(':ref/notes')
  @Audited('case_note.listed', { resourceType: 'assistance_request', idParam: 'ref' })
  notes(@Param('ref', { schema: requestRef }) ref: string) {
    return this.triage.notes(ref);
  }
}
