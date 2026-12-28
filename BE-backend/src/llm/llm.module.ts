import { Global, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Env } from '../config/env.schema.js';
import { FakeChatModel } from './fake-chat.model.js';
import { FakeEmbeddingModel } from './fake-embedding.model.js';
import { GeminiChatModel, GeminiEmbeddingModel } from './gemini.models.js';
import { llmSettingsFrom, type LlmSettings } from './llm.config.js';
import { LLM_SETTINGS } from './llm.tokens.js';
import { ChatModel, EmbeddingModel } from './llm.types.js';
import { LlmService } from './llm.service.js';

/**
 * The model layer (global): `LlmService` for every model call, with the provider picked by
 * LLM_PROVIDER. Tests can override `ChatModel` / `EmbeddingModel` with their own.
 */
@Global()
@Module({
  providers: [
    {
      provide: LLM_SETTINGS,
      inject: [ConfigService],
      useFactory: (config: ConfigService<Env, true>) => llmSettingsFrom(config),
    },
    {
      provide: ChatModel,
      inject: [LLM_SETTINGS],
      useFactory: (settings: LlmSettings) =>
        settings.provider === 'gemini'
          ? new GeminiChatModel(settings.chatModel, settings.apiKey!)
          : new FakeChatModel(settings.chatModel),
    },
    {
      provide: EmbeddingModel,
      inject: [LLM_SETTINGS],
      useFactory: (settings: LlmSettings) =>
        settings.provider === 'gemini'
          ? new GeminiEmbeddingModel(settings.embeddingModel, settings.dimensions, settings.apiKey!)
          : new FakeEmbeddingModel(settings.dimensions, settings.embeddingModel),
    },
    LlmService,
  ],
  exports: [LlmService, LLM_SETTINGS],
})
export class LlmModule {}
