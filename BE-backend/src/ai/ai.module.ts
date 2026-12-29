import { Global, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { MongooseModule } from '@nestjs/mongoose';
import type { Env } from '../config/env.schema.js';
import { llmSettingsFrom } from '../llm/llm.config.js';
import { LLM_SETTINGS } from '../llm/llm.tokens.js';
import { AiController } from './ai.controller.js';
import { AiModelPolicy } from './ai-model.policy.js';
import { AiProviderEntity, AiProviderSchema, AiRouteEntity, AiRouteSchema, AiUsageEntity, AiUsageSchema } from './ai-config.schema.js';
import { AiRegistry } from './ai-registry.service.js';
import { AiService } from './ai.service.js';
import { AiUsageService } from './ai-usage.service.js';
import { ProviderRunner } from './provider-runner.js';

/**
 * The provider-agnostic AI layer (global): which providers and models exist and serve each
 * capability (AiRegistry), how they are called (ProviderRunner), what they cost
 * (AiUsageService) and the admin API over it. See docs/AI_PROVIDERS.md.
 */
@Global()
@Module({
  imports: [
    MongooseModule.forFeature([
      { name: AiProviderEntity.name, schema: AiProviderSchema },
      { name: AiRouteEntity.name, schema: AiRouteSchema },
      { name: AiUsageEntity.name, schema: AiUsageSchema },
    ]),
  ],
  controllers: [AiController],
  providers: [
    {
      provide: LLM_SETTINGS,
      inject: [ConfigService],
      useFactory: (config: ConfigService<Env, true>) => llmSettingsFrom(config),
    },
    AiRegistry,
    AiUsageService,
    {
      provide: ProviderRunner,
      inject: [AiUsageService],
      useFactory: (usage: AiUsageService) => new ProviderRunner((attempt) => usage.record(attempt)),
    },
    AiService,
    AiModelPolicy,
  ],
  exports: [LLM_SETTINGS, AiRegistry, ProviderRunner, AiService, AiUsageService, AiModelPolicy],
})
export class AiModule {}
