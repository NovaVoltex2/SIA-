import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { redactPii } from '../llm/redaction.js';
import type { Capability, MediaFile, RerankResult, WebSearchRequest, WebSearchResult } from './ai.types.js';
import { AiRegistry } from './ai-registry.service.js';
import { ProviderRunner, type RunTarget } from './provider-runner.js';

const DEFAULT_IMAGE_ANSWER_TOKENS = 1024;

/**
 * The capabilities besides chat and embeddings (those are LlmService's). Each needs a route
 * (`/admin/ai/routes`): `available()` tells, and calls without one fail with a 503. Text is
 * redacted like the student's messages before it leaves.
 *
 * Only `rerank` is used by the app so far (RetrievalService). The others are here for features
 * to come: nothing calls them yet.
 */
@Injectable()
export class AiService {
  constructor(
    private readonly registry: AiRegistry,
    private readonly runner: ProviderRunner,
  ) {}

  async available(capability: Capability): Promise<boolean> {
    return !!(await this.registry.targets(capability));
  }

  /** The `limit` documents most relevant to `query`, best first. */
  async rerank(query: string, documents: string[], limit: number, knownNames: readonly string[] = []): Promise<RerankResult[]> {
    const targets = await this.targets('rerank');
    const { text } = redactPii(query, { knownNames });
    const { value } = await this.runner.run(targets, { capability: 'rerank', task: 'knowledge' }, async (client, signal) => {
      const { results, usage } = await client.rerank(text, documents, limit, signal);
      return { value: results, ...(usage && { usage }) };
    });
    return value;
  }

  async searchWeb(request: WebSearchRequest): Promise<WebSearchResult[]> {
    const targets = await this.targets('web_search');
    const query = redactPii(request.query).text;
    const { value } = await this.runner.run(targets, { capability: 'web_search', task: 'search' }, async (client, signal) => ({
      value: await client.search({ ...request, query }, signal),
    }));
    return value;
  }

  async transcribe(audio: MediaFile & { language?: string }): Promise<string> {
    const targets = await this.targets('speech_to_text');
    const { value } = await this.runner.run(targets, { capability: 'speech_to_text', task: 'transcribe' }, async (client, signal) => ({
      value: await client.transcribe(audio, signal),
    }));
    return value;
  }

  async speak(text: string): Promise<MediaFile> {
    const targets = await this.targets('text_to_speech');
    const options = { capability: 'text_to_speech' as const, task: 'speak', repeatable: false };
    const { value } = await this.runner.run(targets, options, async (client, signal, target) => ({
      value: await client.speak(redactPii(text).text, target.parameters ?? {}, signal),
    }));
    return value;
  }

  async describeImage(image: MediaFile, question: string): Promise<string> {
    const targets = await this.targets('image_understanding');
    const { value } = await this.runner.run(targets, { capability: 'image_understanding', task: 'describe' }, async (client, signal, target) => {
      const limit = target.parameters?.maxOutputTokens ?? DEFAULT_IMAGE_ANSWER_TOKENS;
      const { text, usage } = await client.describe(image, redactPii(question).text, limit, signal);
      return { value: text, ...(usage && { usage }) };
    });
    return value;
  }

  async generateImage(prompt: string): Promise<MediaFile> {
    const targets = await this.targets('image_generation');
    const options = { capability: 'image_generation' as const, task: 'generate', repeatable: false };
    const { value } = await this.runner.run(targets, options, async (client, signal) => {
      const { image, usage } = await client.generate(redactPii(prompt).text, signal);
      return { value: image, ...(usage && { usage }) };
    });
    return value;
  }

  private async targets<C extends Capability>(capability: C): Promise<RunTarget<C>[]> {
    const targets = await this.registry.targets(capability);
    if (!targets) throw new ServiceUnavailableException(`No provider is configured for ${capability}`);
    return targets;
  }
}
