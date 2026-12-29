import { Global, Module } from '@nestjs/common';
import { AiModule } from '../ai/ai.module.js';
import { AiRegistry } from '../ai/ai-registry.service.js';
import { ProviderRunner } from '../ai/provider-runner.js';
import { CurrentChatModel, CurrentEmbeddingModel } from '../ai/routed-models.js';
import { AiModelController } from './ai-model.controller.js';
import { ChatModel, EmbeddingModel } from './llm.types.js';
import { LlmService } from './llm.service.js';
import { ModelSwitchService } from './model-switch.service.js';

/**
 * The model layer (global): `LlmService` for every chat and embedding call. Who answers is the
 * AI layer's choice (src/ai). Tests can override `ChatModel` / `EmbeddingModel` with their own.
 */
@Global()
@Module({
  imports: [AiModule],
  controllers: [AiModelController],
  providers: [
    ModelSwitchService,
    {
      provide: ChatModel,
      inject: [AiRegistry, ProviderRunner],
      useFactory: (registry: AiRegistry, runner: ProviderRunner) => new CurrentChatModel(registry, runner),
    },
    {
      provide: EmbeddingModel,
      inject: [AiRegistry, ProviderRunner],
      useFactory: (registry: AiRegistry, runner: ProviderRunner) => new CurrentEmbeddingModel(registry, runner),
    },
    LlmService,
  ],
  exports: [LlmService, AiModule],
})
export class LlmModule {}
