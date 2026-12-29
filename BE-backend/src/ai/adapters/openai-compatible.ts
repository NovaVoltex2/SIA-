import type { z } from 'zod';
import {
  ChatModel,
  EmbeddingModel,
  type ChatResult,
  type ProviderChatRequest,
  type StructuredResult,
  type TokenUsage,
  type UsageReport,
} from '../../llm/llm.types.js';
import { estimateTokens } from '../../llm/text.js';
import type { ImageGeneration, ImageUnderstanding, ModelSpec, ProviderAdapter, ProviderConfig, SpeechToText, TextToSpeech } from '../ai.types.js';
import { bearer, providerFetch, providerJson, sseData } from '../http.js';
import { ProviderError } from '../provider-error.js';
import { parseStructured, portableSchema, withSchemaPrompt } from '../structured.js';

/**
 * The OpenAI REST API, which many providers copy. Not all of it: what differs between them is a
 * preset option or a model feature, never an assumption.
 */
export interface OpenAiOptions {
  /** OpenAI's newer models refuse `max_tokens`; most copies only know that one. */
  tokenParameter?: 'max_tokens' | 'max_completion_tokens';
  /** Whether `stream_options.include_usage` is understood. If not, streamed usage is estimated. */
  streamUsage?: boolean;
  /** Sent when the route sets none. Unset: the provider's own default (some models accept no other). */
  temperature?: number;
}

interface Usage {
  prompt_tokens?: number;
  completion_tokens?: number;
  total_tokens?: number;
}
interface Completion {
  choices?: { message?: { content?: string | null; refusal?: string | null }; delta?: { content?: string | null; refusal?: string | null }; finish_reason?: string | null }[];
  usage?: Usage | null;
  error?: unknown;
}

const optionsOf = (provider: ProviderConfig) => provider.options as OpenAiOptions;

class OpenAiCompatibleChatModel extends ChatModel {
  readonly provider: string;
  readonly modelName: string;

  constructor(
    private readonly config: ProviderConfig,
    private readonly spec: ModelSpec,
  ) {
    super();
    this.provider = config.name;
    this.modelName = spec.name;
  }

  async generate(request: ProviderChatRequest): Promise<ChatResult> {
    const reply = await this.post(this.body(request), request.signal);
    const text = this.text(reply);
    return { text, usage: usageFrom(reply.usage, request, text) };
  }

  async generateStructured<T extends Record<string, unknown>>(request: ProviderChatRequest, schema: z.ZodType<T>): Promise<StructuredResult<T>> {
    const mode = this.spec.features.structuredOutput;
    const format =
      mode === 'json_schema'
        ? { type: 'json_schema', json_schema: { name: request.task, strict: true, schema: portableSchema(schema) } }
        : mode === 'json_object'
          ? { type: 'json_object' }
          : undefined;
    const body = this.body({ ...request, system: withSchemaPrompt(request.system, schema) });
    const reply = await this.post({ ...body, ...(format && { response_format: format }) }, request.signal);
    const text = this.text(reply);
    return { value: parseStructured(text, schema, this.provider), usage: usageFrom(reply.usage, request, text) };
  }

  async *stream(request: ProviderChatRequest): AsyncIterable<string | { usage: TokenUsage }> {
    const response = await providerFetch(this.config, '/chat/completions', {
      headers: bearer(this.config),
      body: { ...this.body(request), stream: true, ...(optionsOf(this.config).streamUsage && { stream_options: { include_usage: true } }) },
      signal: request.signal,
    });
    let output = '';
    let usage: Usage | undefined;
    let finished = false;
    for await (const data of sseData(response)) {
      if (data === '[DONE]') {
        finished = true;
        break;
      }
      let chunk: Completion;
      try {
        chunk = JSON.parse(data) as Completion;
      } catch {
        throw new ProviderError('bad_response', this.provider);
      }
      if (chunk.error) throw new ProviderError('unavailable', this.provider);
      if (chunk.usage) usage = chunk.usage;
      const choice = chunk.choices?.[0];
      this.checkRefusal(choice?.finish_reason, choice?.delta?.refusal);
      if (choice?.finish_reason) finished = true;
      if (choice?.delta?.content) {
        output += choice.delta.content;
        yield choice.delta.content;
      }
    }
    if (!finished) throw new ProviderError('unavailable', this.provider);
    yield { usage: usageFrom(usage, request, output) };
  }

  private body(request: ProviderChatRequest) {
    const { tokenParameter = 'max_tokens', temperature: preset } = optionsOf(this.config);
    const temperature = request.parameters?.temperature ?? preset;
    const thinks = !!this.spec.features.reasoningTokens;
    return {
      model: this.modelName,
      messages: [
        { role: 'system', content: request.system },
        ...(request.history ?? []).map((turn) => ({ role: turn.role === 'student' ? 'user' : 'assistant', content: turn.content })),
        { role: 'user', content: request.context ? `${request.context}\n\nStudent message:\n${request.input}` : request.input },
      ],
      [tokenParameter]: request.maxOutputTokens + (this.spec.features.reasoningTokens ?? 0),
      // Models that think first refuse a temperature, and are the ones that take an effort.
      ...(!thinks && temperature !== undefined && { temperature }),
      ...(thinks && request.parameters?.effort && { reasoning_effort: request.parameters.effort }),
    };
  }

  private post(body: unknown, signal: AbortSignal): Promise<Completion> {
    return providerJson<Completion>(this.config, '/chat/completions', { headers: bearer(this.config), body, signal });
  }

  private text(reply: Completion): string {
    const choice = reply.choices?.[0];
    this.checkRefusal(choice?.finish_reason, choice?.message?.refusal);
    const text = choice?.message?.content;
    if (!text) throw new ProviderError('bad_response', this.provider);
    return text;
  }

  private checkRefusal(finish?: string | null, refusal?: string | null) {
    if (refusal || finish === 'content_filter') throw new ProviderError('refused', this.provider);
  }
}

class OpenAiCompatibleEmbeddingModel extends EmbeddingModel {
  readonly provider: string;
  readonly modelName: string;

  constructor(
    private readonly config: ProviderConfig,
    private readonly spec: ModelSpec,
    readonly dimensions: number,
  ) {
    super();
    this.provider = config.name;
    this.modelName = spec.name;
  }

  async embedDocuments(texts: string[], signal: AbortSignal, report?: UsageReport): Promise<number[][]> {
    if (!texts.length) return [];
    const reply = await providerJson<{ data?: { index: number; embedding: number[] }[]; usage?: Usage }>(this.config, '/embeddings', {
      headers: bearer(this.config),
      body: {
        model: this.modelName,
        input: texts,
        encoding_format: 'float',
        // A model with a single size may refuse the parameter.
        ...(this.spec.features.dimensions?.length !== 1 && { dimensions: this.dimensions }),
      },
      signal,
    });
    if (reply.usage?.prompt_tokens !== undefined) report?.({ inputTokens: reply.usage.prompt_tokens, outputTokens: 0 });
    return checkVectors(this, [...(reply.data ?? [])].sort((a, b) => a.index - b.index).map((row) => row.embedding), texts.length);
  }

  async embedQuery(text: string, signal: AbortSignal, report?: UsageReport): Promise<number[]> {
    return (await this.embedDocuments([text], signal, report))[0];
  }
}

/** Wrong vectors must never be stored or searched with. */
export function checkVectors(model: EmbeddingModel, vectors: number[][], expected: number): number[][] {
  if (vectors.length !== expected || vectors.some((vector) => !Array.isArray(vector) || vector.length !== model.dimensions)) {
    throw new ProviderError('bad_response', model.provider, {
      message: `${model.provider}/${model.modelName} returned ${vectors.length} vectors of ${vectors[0]?.length ?? 0} numbers; expected ${expected} of ${model.dimensions}`,
    });
  }
  return vectors;
}

function usageFrom(usage: Usage | null | undefined, request: ProviderChatRequest, output: string): TokenUsage {
  const prompt = [request.system, request.context, request.input, ...(request.history ?? []).map((turn) => turn.content)].join('\n');
  return { inputTokens: usage?.prompt_tokens ?? estimateTokens(prompt), outputTokens: usage?.completion_tokens ?? estimateTokens(output) };
}

function speechToText(config: ProviderConfig, spec: ModelSpec): SpeechToText {
  return {
    async transcribe(audio, signal) {
      const form = new FormData();
      const extension = audio.mimeType.split(/[/;]/)[1] ?? 'bin';
      form.append('file', new Blob([new Uint8Array(audio.data)], { type: audio.mimeType }), `audio.${extension}`);
      form.append('model', spec.name);
      if (audio.language) form.append('language', audio.language);
      const { text } = await providerJson<{ text?: string }>(config, '/audio/transcriptions', { headers: bearer(config), body: form, signal });
      if (typeof text !== 'string') throw new ProviderError('bad_response', config.name);
      return text;
    },
  };
}

function textToSpeech(config: ProviderConfig, spec: ModelSpec): TextToSpeech {
  return {
    async speak(text, parameters, signal) {
      const response = await providerFetch(config, '/audio/speech', {
        headers: bearer(config),
        body: { model: spec.name, input: text, voice: parameters.voice ?? 'alloy' },
        signal,
      });
      return { data: new Uint8Array(await response.arrayBuffer()), mimeType: response.headers.get('content-type') ?? 'audio/mpeg' };
    },
  };
}

function imageUnderstanding(config: ProviderConfig, spec: ModelSpec): ImageUnderstanding {
  return {
    async describe(image, question, maxOutputTokens, signal) {
      const { tokenParameter = 'max_tokens' } = optionsOf(config);
      const reply = await providerJson<Completion>(config, '/chat/completions', {
        headers: bearer(config),
        body: {
          model: spec.name,
          [tokenParameter]: maxOutputTokens + (spec.features.reasoningTokens ?? 0),
          messages: [
            {
              role: 'user',
              content: [
                { type: 'text', text: question },
                { type: 'image_url', image_url: { url: `data:${image.mimeType};base64,${Buffer.from(image.data).toString('base64')}` } },
              ],
            },
          ],
        },
        signal,
      });
      const text = reply.choices?.[0]?.message?.content;
      if (!text) throw new ProviderError('bad_response', config.name);
      const { prompt_tokens: input, completion_tokens: output } = reply.usage ?? {};
      return { text, ...(input !== undefined && { usage: { inputTokens: input, outputTokens: output ?? 0 } }) };
    },
  };
}

function imageGeneration(config: ProviderConfig, spec: ModelSpec): ImageGeneration {
  return {
    async generate(prompt, signal) {
      const reply = await providerJson<{
        data?: { b64_json?: string }[];
        output_format?: string;
        usage?: { input_tokens?: number; output_tokens?: number };
      }>(config, '/images/generations', { headers: bearer(config), body: { model: spec.name, prompt }, signal });
      const data = reply.data?.[0]?.b64_json;
      if (!data) throw new ProviderError('bad_response', config.name);
      return {
        image: { data: new Uint8Array(Buffer.from(data, 'base64')), mimeType: `image/${reply.output_format ?? 'png'}` },
        ...(reply.usage && { usage: { inputTokens: reply.usage.input_tokens ?? 0, outputTokens: reply.usage.output_tokens ?? 0 } }),
      };
    },
  };
}

export const openAiCompatibleAdapter: ProviderAdapter = {
  key: 'optional',
  customBaseUrl: true,
  assumedFeatures: { streaming: true, structuredOutput: 'prompt' },
  clients: {
    chat: (config, spec) => new OpenAiCompatibleChatModel(config, spec),
    embedding: (config, spec, { dimensions }) => new OpenAiCompatibleEmbeddingModel(config, spec, dimensions),
    speech_to_text: speechToText,
    text_to_speech: textToSpeech,
    image_understanding: imageUnderstanding,
    image_generation: imageGeneration,
  },
  async check(config, signal) {
    try {
      const { data } = await providerJson<{ data?: { id: string }[] }>(config, '/models', { method: 'GET', headers: bearer(config), signal });
      return data?.map((model) => model.id) ?? null;
    } catch (error) {
      // Some copies of the API don't list models: reachable, but nothing to compare with.
      if (error instanceof ProviderError && error.kind === 'model_not_found') return null;
      throw error;
    }
  },
};
