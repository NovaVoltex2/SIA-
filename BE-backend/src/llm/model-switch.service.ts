import { BadRequestException, ConflictException, Inject, Injectable } from '@nestjs/common';
import { AiRegistry } from '../ai/ai-registry.service.js';
import { LLM_SETTINGS } from './llm.tokens.js';
import type { LlmModelSettings } from './llm.config.js';
import type { LlmProvider } from './llm.types.js';

/**
 * The short form of `/admin/ai/routes/chat`: one provider with its usual model, no fallbacks.
 * Same stored route, so both always agree.
 */
@Injectable()
export class ModelSwitchService {
  constructor(
    private readonly registry: AiRegistry,
    @Inject(LLM_SETTINGS) private readonly settings: LlmModelSettings,
  ) {}

  async status() {
    const candidates = await this.registry.candidates('chat');
    const route = (await this.registry.route('chat'))!;
    const embedding = (await this.registry.route('embedding'))!.target;
    return {
      provider: route.target.provider,
      model: route.target.model,
      source: route.source,
      ...(route.updatedBy && { updatedBy: route.updatedBy, updatedAt: route.updatedAt }),
      default: { provider: this.settings.provider, model: this.settings.chatModel },
      options: await Promise.all(
        candidates.map(async (candidate) => {
          // Only asks servers of our own: a status page shouldn't call every vendor.
          const problem = this.registry.isLocal(candidate.provider) ? await this.registry.availability(candidate) : null;
          return { ...candidate, ready: !problem, ...(problem && { problem }) };
        }),
      ),
      embeddings: {
        provider: embedding.provider,
        model: embedding.model,
        dimensions: embedding.parameters?.dimensions ?? this.settings.dimensions,
      },
    };
  }

  async use(provider: LlmProvider, userId: string) {
    if (!this.registry.knows(provider)) throw new BadRequestException(`There is no provider called ${provider}`);
    const model = await this.registry.usualModel(provider, 'chat');
    if (!model) throw new ConflictException(`${provider} has no chat model registered`);
    await this.registry.saveRoute('chat', { provider, model }, [], userId);
    return this.status();
  }

  /** Back to LLM_PROVIDER. */
  async reset() {
    await this.registry.resetRoute('chat');
    return this.status();
  }
}
