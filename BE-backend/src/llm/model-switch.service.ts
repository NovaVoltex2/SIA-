import { ConflictException, Inject, Injectable, Logger } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import type { Model } from 'mongoose';
import type { LlmModelSettings } from './llm.config.js';
import { LlmModelEntity } from './llm-model.schema.js';
import { LLM_SETTINGS } from './llm.tokens.js';
import type { ChatModel, LlmProvider } from './llm.types.js';
import { createChatModel } from './model-factory.js';
import { ollamaProblem } from './ollama.models.js';

const ROW_ID = 'chat';
/** How long an instance may keep using the previous choice after a switch. */
export const MODEL_CHOICE_TTL_MS = 5000;

type Choice = Pick<LlmModelEntity, 'provider' | 'updatedBy' | 'updatedAt'>;

/**
 * Which chat model answers now: the one a super admin picked (`llm_model`, so the API and the
 * worker agree), or LLM_PROVIDER. Only the chat model can be switched: embeddings of another
 * model can't be compared with the stored ones, so they stay an environment setting.
 */
@Injectable()
export class ModelSwitchService {
  private readonly logger = new Logger(ModelSwitchService.name);
  private readonly models = new Map<LlmProvider, ChatModel>();
  private choice: Choice | null = null;
  private readAt = 0;
  private reading: Promise<void> | null = null;

  constructor(
    @InjectModel(LlmModelEntity.name) private readonly rows: Model<LlmModelEntity>,
    @Inject(LLM_SETTINGS) private readonly settings: LlmModelSettings,
  ) {}

  /** The model for the next call. A database failure keeps the last known choice. */
  async current(): Promise<ChatModel> {
    if (Date.now() - this.readAt >= MODEL_CHOICE_TTL_MS) {
      this.reading ??= this.refresh().finally(() => (this.reading = null));
      await this.reading;
    }
    return this.lastKnown();
  }

  /** The model of the last read, without going to the database. */
  lastKnown(): ChatModel {
    return this.model(this.choice?.provider ?? this.settings.provider);
  }

  async status() {
    await this.refresh(true);
    const active = this.lastKnown();
    const { settings, choice } = this;
    return {
      provider: active.provider,
      model: active.modelName,
      source: choice ? ('api' as const) : ('environment' as const),
      ...(choice && { updatedBy: choice.updatedBy, updatedAt: choice.updatedAt }),
      default: { provider: settings.provider, model: settings.chatModel },
      options: await Promise.all(
        settings.allowedProviders.map(async (provider) => {
          const problem = await this.problem(provider);
          return { provider, model: settings.chatModels[provider], ready: !problem, ...(problem && { problem }) };
        }),
      ),
      embeddings: {
        provider: settings.embeddingProvider,
        model: settings.embeddingModel,
        dimensions: settings.dimensions,
      },
    };
  }

  /** Uses `provider` from now on (other instances within MODEL_CHOICE_TTL_MS). */
  async use(provider: LlmProvider, userId: string) {
    if (!this.settings.allowedProviders.includes(provider)) {
      throw new ConflictException(`${provider} can't be used here. Available: ${this.settings.allowedProviders.join(', ')}`);
    }
    const problem = await this.problem(provider);
    if (problem) throw new ConflictException(problem);
    await this.rows.updateOne(
      { _id: ROW_ID },
      { $set: { provider, updatedBy: userId, updatedAt: new Date() } },
      { upsert: true },
    );
    return this.status();
  }

  /** Back to LLM_PROVIDER. */
  async reset() {
    await this.rows.deleteOne({ _id: ROW_ID });
    return this.status();
  }

  private async refresh(strict = false): Promise<void> {
    try {
      const row = await this.rows.findById(ROW_ID).lean<Choice>();
      // A choice this deployment doesn't allow (no key any more, production) falls back to the default.
      const usable = row && this.settings.allowedProviders.includes(row.provider);
      if (row && !usable) this.logger.warn(`Ignoring the stored chat model provider "${row.provider}": not available here`);
      this.choice = usable ? row : null;
    } catch (error) {
      if (strict) throw error;
      this.logger.error(`Reading the chat model choice failed, keeping the last one: ${(error as Error).message}`);
    }
    this.readAt = Date.now();
  }

  private async problem(provider: LlmProvider): Promise<string | null> {
    return provider === 'ollama' ? ollamaProblem(this.settings.ollama, this.settings.chatModels.ollama) : null;
  }

  private model(provider: LlmProvider): ChatModel {
    let model = this.models.get(provider);
    if (!model) this.models.set(provider, (model = createChatModel(this.settings, provider)));
    return model;
  }
}
