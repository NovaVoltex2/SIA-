import { Controller, Get, Query } from '@nestjs/common';
import { Can } from '@nestjs/authorization';
import {
  ApiBearerAuth,
  ApiForbiddenResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { AuditPolicy } from './audit.policy.js';
import { auditLogsQuerySchema, type AuditLogsQuery } from './audit.schemas.js';
import { AuditService } from './audit.service.js';

@ApiTags('admin: audit')
@ApiBearerAuth()
@ApiForbiddenResponse({ description: 'Not a super_admin' })
@Can(AuditPolicy, 'read')
@Controller('admin/audit-logs')
export class AuditController {
  constructor(private readonly audit: AuditService) {}

  @ApiOperation({
    summary: 'Search the audit log',
    description:
      'Newest first. Filters: actorId, action, resourceType + resourceId, caseRef (every entry of a ' +
      'case), outcome, from/to (ISO dates, inclusive). Page with `cursor` = the last `nextCursor`.',
  })
  @Get()
  @ApiOkResponse({ description: '{ items, nextCursor }' })
  list(@Query({ schema: auditLogsQuerySchema }) query: AuditLogsQuery) {
    return this.audit.list(query);
  }
}
