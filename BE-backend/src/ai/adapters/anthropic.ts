import Anthropic from '@anthropic-ai/sdk';
import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod';
import type { z } from 'zod';
import { ChatModel, type ChatResult, type ProviderChatRequest, type StructuredResult, type TokenUsage } from '../../llm/llm.types.js';
import type { ImageUnderstanding, ModelSpec, ProviderAdapter, ProviderConfig } from '../ai.types.js';
import { ProviderError, toProviderError } from '../provider-error.js';
import { parseStructured } from '../structured.js';

/** Retries and time limits are the runner's, so the SDK's own are off. */
function clientOf(config: ProviderConfig): Anthropic {
  return new Anthropic({ apiKey: config.apiKey ?? '', authToken: null, ...(config.baseUrl && { baseURL: config.baseUrl }), maxRetries: 0 });
}

/** Claude through the official SDK. The API has no embeddings, and current models take no temperature. */
class AnthropicChatModel extends ChatModel {
  readonly provider: string;
  readonly modelName: string;
  private readonly client: Anthropic;

  constructor(
    config: ProviderConfig,
    private readonly spec: ModelSpec,
  ) {
    super();
    this.provider = config.name;
    this.modelName = spec.name;
    this.client = clientOf(config);
  }

  async generate(request: ProviderChatRequest): Promise<ChatResult> {
    const message = await this.client.messages.create(this.body(request), { signal: request.signal });
    checkStop(message.stop_reason, this.provider);
    return { text: textOf(message), usage: usageOf(message.usage) };
  }

  async generateStructured<T extends Record<string, unknown>>(request: ProviderChatRequest, schema: z.ZodType<T>): Promise<StructuredResult<T>> {
    const body = this.body(request);
    const message = await this.client.messages.create(
      { ...body, output_config: { ...body.output_config, format: zodOutputFormat(schema) } },
      { signal: request.signal },
    );
    checkStop(message.stop_reason, this.provider);
    // Cut off, or never matched the schema: whatever parses is not an answer.
    if (message.stop_reason !== 'end_turn') throw new ProviderError('bad_response', this.provider);
    return { value: parseStructured(textOf(message), schema, this.provider), usage: usageOf(message.usage) };
  }

  async *stream(request: ProviderChatRequest): AsyncIterable<string | { usage: TokenUsage }> {
    const stream = this.client.messages.stream(this.body(request), { signal: request.signal });
    for await (const event of stream) {
      if (event.type === 'content_block_delta' && event.delta.type === 'text_delta') yield event.delta.text;
    }
    const message = await stream.finalMessage();
    checkStop(message.stop_reason, this.provider);
    yield { usage: usageOf(message.usage) };
  }

  private body(request: ProviderChatRequest) {
    const thinking = this.spec.features.reasoningTokens ?? 0;
    // Short classifications and grounded answers: low effort unless the route says otherwise.
    const effort = request.parameters?.effort ?? (thinking ? ('low' as const) : undefined);
    return {
      model: this.modelName,
      // Thinking counts towards the limit, so it gets room of its own.
      max_tokens: request.maxOutputTokens + thinking,
      system: request.system,
      messages: [
        ...(request.history ?? []).map((turn) => ({
          role: turn.role === 'student' ? ('user' as const) : ('assistant' as const),
          content: turn.content,
        })),
        { role: 'user' as const, content: request.context ? `${request.context}\n\nStudent message:\n${request.input}` : request.input },
      ],
      ...(effort && { output_config: { effort } }),
    };
  }
}

function textOf(message: Anthropic.Message): string {
  return message.content.flatMap((block) => (block.type === 'text' ? [block.text] : [])).join('');
}

function usageOf(usage: Anthropic.Usage): TokenUsage {
  return {
    inputTokens: usage.input_tokens + (usage.cache_creation_input_tokens ?? 0) + (usage.cache_read_input_tokens ?? 0),
    outputTokens: usage.output_tokens,
  };
}

function checkStop(reason: string | null, provider: string) {
  if (reason === 'refusal') throw new ProviderError('refused', provider);
}

const IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/gif', 'image/webp'] as const;

function imageUnderstanding(config: ProviderConfig, spec: ModelSpec): ImageUnderstanding {
  const client = clientOf(config);
  return {
    async describe(image, question, maxOutputTokens, signal) {
      const type = IMAGE_TYPES.find((known) => known === image.mimeType);
      if (!type) throw new ProviderError('invalid_request', config.name);
      const message = await client.messages.create(
        {
          model: spec.name,
          max_tokens: maxOutputTokens + (spec.features.reasoningTokens ?? 0),
          messages: [
            {
              role: 'user',
              content: [
                { type: 'image', source: { type: 'base64', media_type: type, data: Buffer.from(image.data).toString('base64') } },
                { type: 'text', text: question },
              ],
            },
          ],
        },
        { signal },
      );
      checkStop(message.stop_reason, config.name);
      return { text: textOf(message), usage: usageOf(message.usage) };
    },
  };
}

export const anthropicAdapter: ProviderAdapter = {
  key: 'required',
  customBaseUrl: false,
  assumedFeatures: { streaming: true, structuredOutput: 'json_schema', toolCalling: true, vision: true },
  clients: {
    chat: (config, spec) => new AnthropicChatModel(config, spec),
    image_understanding: imageUnderstanding,
  },
  async check(config, signal) {
    try {
      const names: string[] = [];
      for await (const model of clientOf(config).models.list({ limit: 1000 }, { signal })) names.push(model.id);
      return names;
    } catch (error) {
      throw toProviderError(error, config.name, signal);
    }
  },
};
