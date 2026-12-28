import type { z } from 'zod';
import { ChatModel, type ProviderChatRequest } from './llm.types.js';
import type { ModelSwitchService } from './model-switch.service.js';

/** The app's `ChatModel`: whichever model ModelSwitchService says is in use. */
export class SwitchableChatModel extends ChatModel {
  constructor(private readonly choice: ModelSwitchService) {
    super();
  }

  get provider() {
    return this.choice.lastKnown().provider;
  }

  get modelName() {
    return this.choice.lastKnown().modelName;
  }

  override current() {
    return this.choice.current();
  }

  async generate(request: ProviderChatRequest) {
    return (await this.current()).generate(request);
  }

  async generateStructured<T extends Record<string, unknown>>(request: ProviderChatRequest, schema: z.ZodType<T>) {
    return (await this.current()).generateStructured(request, schema);
  }

  async *stream(request: ProviderChatRequest) {
    yield* (await this.current()).stream(request);
  }
}
