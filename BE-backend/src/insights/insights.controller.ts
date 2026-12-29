import { Controller, Get, Header, Query, Res } from '@nestjs/common';
import { Can } from '@nestjs/authorization';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiForbiddenResponse,
  ApiOperation,
  ApiProduces,
  ApiTags,
} from '@nestjs/swagger';
import type { Response } from 'express';
import { InsightsPolicy } from './insights.policy.js';
import {
  byCategoryQuerySchema,
  exportQuerySchema,
  insightsQuerySchema,
  type ByCategoryQuery,
  type ExportQuery,
  type InsightsQuery,
} from './insights.schemas.js';
import { InsightsService } from './insights.service.js';

/**
 * Reports over requests submitted in [from, to) (default: the last 30 days), optionally for one
 * category (`categorySlug`) or provider (`providerId`). Counts and durations only.
 */
@ApiTags('admin: insights')
@ApiBearerAuth()
@ApiForbiddenResponse({ description: 'Not an admin or rights officer' })
@ApiBadRequestResponse({ description: 'Invalid filter or a range over 366 days' })
@Can(InsightsPolicy, 'view')
@Controller('admin/insights')
export class InsightsController {
  constructor(private readonly insights: InsightsService) {}

  @ApiOperation({
    summary: 'Request totals',
    description: 'Requests by status and urgency, open vs closed, escalations.',
  })
  @Get('overview')
  overview(@Query({ schema: insightsQuerySchema }) query: InsightsQuery) {
    return this.insights.overview(query);
  }

  @ApiOperation({
    summary: 'Requests by category',
    description: 'Requests per category, optionally in `week` or `month` buckets (UTC).',
  })
  @Get('requests-by-category')
  requestsByCategory(@Query({ schema: byCategoryQuerySchema }) query: ByCategoryQuery) {
    return this.insights.requestsByCategory(query);
  }

  @ApiOperation({
    summary: 'Response times',
    description: 'Median and 90th percentile, in milliseconds, from the status history.',
  })
  @Get('response-times')
  responseTimes(@Query({ schema: insightsQuerySchema }) query: InsightsQuery) {
    return this.insights.responseTimes(query);
  }

  @ApiOperation({
    summary: 'Referral outcomes',
    description: 'Referrals proposed in the range, by current status, overall and per provider.',
  })
  @Get('referral-outcomes')
  referralOutcomes(@Query({ schema: insightsQuerySchema }) query: InsightsQuery) {
    return this.insights.referralOutcomes(query);
  }

  @ApiOperation({
    summary: 'Current load per provider',
    description: 'Active referrals per provider right now, with its accepting flag.',
  })
  @Get('providers/load')
  providersLoad(@Query({ schema: insightsQuerySchema }) query: InsightsQuery) {
    return this.insights.providersLoad(query);
  }

  @ApiOperation({
    summary: 'Download a report as CSV',
    description: 'One dataset (`dataset=overview|requests-by-category|...`) as a CSV download.',
  })
  @Get('export.csv')
  @ApiProduces('text/csv')
  @Header('Content-Type', 'text/csv; charset=utf-8')
  @Header('Cache-Control', 'no-store')
  async exportCsv(
    @Query({ schema: exportQuerySchema }) query: ExportQuery,
    @Res({ passthrough: true }) res: Response,
  ) {
    const { filename, csv } = await this.insights.exportCsv(query);
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    return csv;
  }
}
