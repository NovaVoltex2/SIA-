import { Body, Controller, Get, HttpCode, Param, Post } from '@nestjs/common';
import { CurrentUser } from '@nestjs/authentication';
import { Can } from '@nestjs/authorization';
import {
  ApiBearerAuth,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { Audited } from '../audit/audited.decorator.js';
import { assistantApprovalSchema, type AssistantApprovalInput } from '../conversations/conversations.schemas.js';
import { ResponsePolicy } from '../response/response.policy.js';
import { requestRef } from '../response/response.schemas.js';
import type { User } from '../users/user.types.js';
import { AgentService } from './agent.service.js';

/**
 * Staff review of summaries the assistant drafted in sensitive categories (high or critical):
 * nothing reaches the provider until a rights officer or admin approves it.
 */
@ApiTags('triage')
@ApiBearerAuth()
@ApiForbiddenResponse({ description: 'Not a rights officer or admin' })
@Can(ResponsePolicy, 'triage')
@Controller('triage')
export class AssistantApprovalsController {
  constructor(private readonly agent: AgentService) {}

  @ApiOperation({
    summary: 'List assistant summaries waiting for approval',
    description:
      'Requests the assistant filed in sensitive categories. Nothing reaches the provider until staff ' +
      'approve.',
  })
  @Get('assistant-approvals')
  @Audited('assistant_approval.listed', { resourceType: 'assistance_request' })
  list() {
    return this.agent.pendingApprovals();
  }

  @ApiOperation({
    summary: 'Approve or reject an assistant summary',
    description:
      '`summary` replaces the text the assistant drafted. The conversation then resumes with the ' +
      'decision.',
  })
  @Post('requests/:ref/assistant-approval')
  @HttpCode(200)
  @ApiNotFoundResponse({ description: 'No assistant request waiting for approval with this reference' })
  @Audited(
    (call) => `assistant_approval.${(call.body as AssistantApprovalInput).decision === 'approve' ? 'approved' : 'rejected'}`,
    {
      resourceType: 'assistance_request',
      idParam: 'ref',
      meta: (call) => ({ summaryEdited: !!(call.body as AssistantApprovalInput).summary }),
    },
  )
  decide(
    @CurrentUser() user: User,
    @Param('ref', { schema: requestRef }) ref: string,
    @Body({ schema: assistantApprovalSchema }) body: AssistantApprovalInput,
  ) {
    return this.agent.decideApproval(user, ref, body);
  }
}
