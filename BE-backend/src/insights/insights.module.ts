import { Module } from '@nestjs/common';
import { NetworkModule } from '../network/network.module.js';
import { ResponseModule } from '../response/response.module.js';
import { InsightsController } from './insights.controller.js';
import { InsightsPolicy } from './insights.policy.js';
import { InsightsService } from './insights.service.js';

/**
 * SIA Insights: admin reports. Owns no collection: it reads aggregates through
 * ResponseStatsRepository and provider names through ProvidersRepository.
 */
@Module({
  imports: [ResponseModule, NetworkModule],
  controllers: [InsightsController],
  providers: [InsightsService, InsightsPolicy],
})
export class InsightsModule {}
