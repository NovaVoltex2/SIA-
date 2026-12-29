import { Body, Controller, Get, HttpCode, Param, Post, Query } from '@nestjs/common';
import { Can } from '@nestjs/authorization';
import {
  ApiBearerAuth,
  ApiConflictResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOperation,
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

  @ApiOperation({ summary: 'List requests to triage' })
  @Get()
  @Audited('request.listed', { resourceType: 'assistance_request' })
  list(@Query({ schema: triageQuerySchema }) query: TriageQuery) {
    return this.triage.list(query);
  }

  @ApiOperation({ summary: 'Get a request', description: 'With its student and referrals.' })
  @Get(':ref')
  @Audited('request.viewed', { resourceType: 'assistance_request', idParam: 'ref' })
  get(@Param('ref', { schema: requestRef }) ref: string) {
    return this.triage.get(ref);
  }

  @ApiOperation({
    summary: 'Triage a request',
    description:
      'Takes a new or escalated request into triage. Can also correct the category and urgency, then ' +
      'or later while it is open.',
  })
  @Post(':ref/triage')
  @HttpCode(200)
  triageRequest(
    @Param('ref', { schema: requestRef }) ref: string,
    @Body({ schema: triageSchema }) body: TriageInput,
  ) {
    return this.triage.triage(ref, body);
  }

  @ApiOperation({
    summary: 'Propose a provider for a request',
    description: 'Proposes a provider; the student consents before the provider sees anything.',
  })
  @Post(':ref/referrals')
  @HttpCode(200)
  refer(
    @Param('ref', { schema: requestRef }) ref: string,
    @Body({ schema: referSchema }) body: ReferInput,
  ) {
    return this.triage.refer(ref, body);
  }

  @ApiOperation({
    summary: 'Escalate a request as an emergency',
    description: 'Sets the urgency to `critical` and alerts the on-call officers. A note is required.',
  })
  @Post(':ref/escalate')
  @HttpCode(200)
  escalate(
    @Param('ref', { schema: requestRef }) ref: string,
    @Body({ schema: requiredNoteSchema }) body: RequiredNoteInput,
  ) {
    return this.triage.escalate(ref, body.note);
  }

  @ApiOperation({ summary: 'Close a request', description: 'Ends any active referral. A note is required.' })
  @Post(':ref/close')
  @HttpCode(200)
  close(
    @Param('ref', { schema: requestRef }) ref: string,
    @Body({ schema: requiredNoteSchema }) body: RequiredNoteInput,
  ) {
    return this.triage.close(ref, body.note);
  }

  @ApiOperation({ summary: "Read every provider's case notes", description: 'Rights officers only (403 for admins).' })
  @Get(':ref/notes')
  @Audited('case_note.listed', { resourceType: 'assistance_request', idParam: 'ref' })
  notes(@Param('ref', { schema: requestRef }) ref: string) {
    return this.triage.notes(ref);
  }
}
