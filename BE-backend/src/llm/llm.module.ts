import { Global, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { MongooseModule } from '@nestjs/mongoose';
import type { Env } from '../config/env.schema.js';
import { llmSettingsFrom, type LlmModelSettings } from './llm.config.js';
import { LLM_SETTINGS } from './llm.tokens.js';
import { ChatModel, EmbeddingModel } from './llm.types.js';
import { LlmService } from './llm.service.js';
import { AiModelController } from './ai-model.controller.js';
import { AiModelPolicy } from './ai-model.policy.js';
import { LlmModelEntity, LlmModelSchema } from './llm-model.schema.js';
import { createEmbeddingModel } from './model-factory.js';
import { ModelSwitchService } from './model-switch.service.js';
import { SwitchableChatModel } from './switchable-chat.model.js';

/**
 * The model layer (global): `LlmService` for every model call, with the provider picked by
 * LLM_PROVIDER, or by a super admin while the app runs (`/admin/ai-model`). Tests can override `ChatModel` / `EmbeddingModel` with their own.
 */
@Global()
@Module({
  imports: [MongooseModule.forFeature([{ name: LlmModelEntity.name, schema: LlmModelSchema }])],
  controllers: [AiModelController],
  providers: [
    {
      provide: LLM_SETTINGS,
      inject: [ConfigService],
      useFactory: (config: ConfigService<Env, true>) => llmSettingsFrom(config),
    },
    ModelSwitchService,
    AiModelPolicy,
    {
      provide: ChatModel,
      inject: [ModelSwitchService],
      useFactory: (choice: ModelSwitchService) => new SwitchableChatModel(choice),
    },
    {
      provide: EmbeddingModel,
      inject: [LLM_SETTINGS],
      useFactory: (settings: LlmModelSettings) => createEmbeddingModel(settings),
    },
    LlmService,
  ],
  exports: [LlmService, LLM_SETTINGS],
})
export class LlmModule {}
