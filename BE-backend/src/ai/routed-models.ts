import type { z } from 'zod';
import { ChatModel, EmbeddingModel, type ProviderChatRequest, type UsageReport } from '../llm/llm.types.js';
import type { Capability } from './ai.types.js';
import type { ProviderRunner, RunTarget } from './provider-runner.js';

/** The chat route at one moment: its model, then its fallbacks. A call starts and ends on the same one. */
export class RoutedChat extends ChatModel {
  /** Long enough for every fallback to get its own limit. */
  override readonly timeoutMs: number;

  constructor(
    private readonly targets: RunTarget<'chat'>[],
    private readonly runner: ProviderRunner,
  ) {
    super();
    this.timeoutMs = targets.reduce((total, target) => total + target.timeoutMs, 0);
  }

  get provider() {
    return this.targets[0].provider.name;
  }

  get modelName() {
    return this.targets[0].model.name;
  }

  async generate(request: ProviderChatRequest) {
    const { value, usage, servedBy } = await this.runner.run(this.targets, options(request), async (client, signal, target) => {
      const result = await client.generate(forTarget(request, signal, target));
      return { value: result.text, usage: result.usage };
    });
    return { text: value, usage: usage!, servedBy };
  }

  async generateStructured<T extends Record<string, unknown>>(request: ProviderChatRequest, schema: z.ZodType<T>) {
    const { value, usage, servedBy } = await this.runner.run(this.targets, options(request), (client, signal, target) =>
      client.generateStructured(forTarget(request, signal, target), schema),
    );
    return { value, usage: usage!, servedBy };
  }

  stream(request: ProviderChatRequest) {
    return this.runner.stream(this.targets, options(request), (client, signal, target) => client.stream(forTarget(request, signal, target)));
  }
}

function options(request: ProviderChatRequest) {
  return { capability: 'chat' as const, task: request.task, signal: request.signal };
}

function forTarget(request: ProviderChatRequest, signal: AbortSignal, { parameters }: RunTarget<'chat'>): ProviderChatRequest {
  return {
    ...request,
    signal,
    maxOutputTokens: Math.min(request.maxOutputTokens, parameters?.maxOutputTokens ?? Infinity),
    ...(parameters && { parameters }),
  };
}

/** One embedding model behind the runner. Never a fallback: another model's vectors mean something else. */
export class RoutedEmbedding extends EmbeddingModel {
  override readonly timeoutMs: number;
  override readonly minScore?: number;
  override readonly version: string;

  constructor(
    private readonly target: RunTarget<'embedding'>,
    private readonly runner: ProviderRunner,
  ) {
    super();
    this.timeoutMs = target.timeoutMs;
    this.minScore = target.parameters?.minScore;
    this.version = target.client.version;
  }

  get provider() {
    return this.target.provider.name;
  }

  get modelName() {
    return this.target.model.name;
  }

  get dimensions() {
    return this.target.client.dimensions;
  }

  embedDocuments(texts: string[], signal: AbortSignal, report?: UsageReport) {
    return this.run('documents', signal, report, (client, inner, count) => client.embedDocuments(texts, inner, count));
  }

  embedQuery(text: string, signal: AbortSignal, report?: UsageReport) {
    return this.run('query', signal, report, (client, inner, count) => client.embedQuery(text, inner, count));
  }

  private async run<T>(
    task: string,
    signal: AbortSignal,
    report: UsageReport | undefined,
    work: (client: EmbeddingModel, signal: AbortSignal, report: UsageReport) => Promise<T>,
  ): Promise<T> {
    const { value, usage } = await this.runner.run([this.target], { capability: 'embedding', task, signal }, async (client, inner) => {
      let counted = { inputTokens: 0, outputTokens: 0 };
      const result = await work(client, inner, (tokens) => (counted = tokens));
      return { value: result, usage: counted };
    });
    report?.(usage!);
    return value;
  }
}

/** Where the current route comes from: the registry, or a fixed one (evaluation commands). */
export interface TargetSource {
  targets<C extends Capability>(capability: C): Promise<RunTarget<C>[] | null>;
  /** Without waiting for the database. */
  lastTargets<C extends Capability>(capability: C): RunTarget<C>[] | null;
}

/** The app's `ChatModel`: whatever the registry says serves chat now. */
export class CurrentChatModel extends ChatModel {
  constructor(
    private readonly source: TargetSource,
    private readonly runner: ProviderRunner,
  ) {
    super();
  }

  get provider() {
    return this.source.lastTargets('chat')![0].provider.name;
  }

  get modelName() {
    return this.source.lastTargets('chat')![0].model.name;
  }

  override async current() {
    return new RoutedChat((await this.source.targets('chat'))!, this.runner);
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

/** The app's `EmbeddingModel`: whatever the registry says makes embeddings now. */
export class CurrentEmbeddingModel extends EmbeddingModel {
  constructor(
    private readonly source: TargetSource,
    private readonly runner: ProviderRunner,
  ) {
    super();
  }

  private get last() {
    return new RoutedEmbedding(this.source.lastTargets('embedding')![0], this.runner);
  }

  get provider() {
    return this.last.provider;
  }

  get modelName() {
    return this.last.modelName;
  }

  get dimensions() {
    return this.last.dimensions;
  }

  override get space() {
    return this.last.space;
  }

  override async current() {
    return new RoutedEmbedding((await this.source.targets('embedding'))![0], this.runner);
  }

  async embedDocuments(texts: string[], signal: AbortSignal, report?: UsageReport) {
    return (await this.current()).embedDocuments(texts, signal, report);
  }

  async embedQuery(text: string, signal: AbortSignal, report?: UsageReport) {
    return (await this.current()).embedQuery(text, signal, report);
  }
}
