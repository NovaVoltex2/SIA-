import type { ChatModel, EmbeddingModel, TokenUsage } from '../llm/llm.types.js';

/**
 * The provider-agnostic AI layer: what the app can ask of a model (capabilities), what a model
 * can do (features), and the contract an adapter fulfils. Nothing outside `adapters/` and
 * `provider-presets.ts` names a vendor. See docs/AI_PROVIDERS.md.
 */

export const CAPABILITIES = [
  'chat',
  'embedding',
  'rerank',
  'web_search',
  'speech_to_text',
  'text_to_speech',
  'image_understanding',
  'image_generation',
] as const;
/** Each capability has its own provider and model (a "route"), independent of the others. */
export type Capability = (typeof CAPABILITIES)[number];

/** How a model is held to a JSON schema. The reply is validated against it in every case. */
export const STRUCTURED_OUTPUT_MODES = ['json_schema', 'json_object', 'prompt', 'none'] as const;
export type StructuredOutputMode = (typeof STRUCTURED_OUTPUT_MODES)[number];

export interface ModelFeatures {
  streaming?: boolean;
  structuredOutput?: StructuredOutputMode;
  toolCalling?: boolean;
  vision?: boolean;
  /** Input and output tokens together. Unset: unknown. */
  contextTokens?: number;
  maxOutputTokens?: number;
  /** Output tokens allowed on top of the answer for models that think first (0 or unset: none). */
  reasoningTokens?: number;
  /** Vector sizes the model can produce. One size: fixed, never sent. Unset: unknown. */
  dimensions?: number[];
}

/** USD. Set by an admin with the model: prices change, so the code holds none. */
export interface ModelPrice {
  inputPerMillion?: number;
  outputPerMillion?: number;
  /** Per request, search, image... */
  perRequest?: number;
}

export interface ModelSpec {
  name: string;
  capabilities: Capability[];
  features: ModelFeatures;
  price?: ModelPrice;
}

export const EFFORTS = ['low', 'medium', 'high'] as const;

/** Per-route settings. An adapter ignores what its API doesn't have. */
export interface ModelParameters {
  temperature?: number;
  /** Lowers LLM_MAX_OUTPUT_TOKENS for this route; never raises it. */
  maxOutputTokens?: number;
  effort?: (typeof EFFORTS)[number];
  /** Embedding: the vector size. */
  dimensions?: number;
  /** Embedding: relevance threshold for this model's scores. */
  minScore?: number;
  /** Text to speech. */
  voice?: string;
}

export interface RouteTarget {
  provider: string;
  model: string;
  parameters?: ModelParameters;
}

/** A provider as the runtime uses it: preset, environment and database merged. Holds the key: never return it. */
export interface ProviderConfig {
  name: string;
  label: string;
  /** Which adapter speaks its API (`adapters/index.ts`). */
  adapter: string;
  builtIn: boolean;
  enabled: boolean;
  baseUrl?: string;
  apiKey?: string;
  keySource?: 'environment' | 'stored';
  /** Limit per call; unset, LLM_TIMEOUT_MS. */
  timeoutMs?: number;
  /** Calls at the same time, per app instance. */
  maxConcurrency: number;
  /** Requests per minute, per app instance. Unset: no limit of ours. */
  requestsPerMinute?: number;
  models: ModelSpec[];
  /** Adapter-specific settings from the preset (never from the API). */
  options: Record<string, unknown>;
}

export interface RerankResult {
  /** Position in the documents given. */
  index: number;
  /** 0..1, comparable within one call only. */
  score: number;
}
export interface Reranker {
  rerank(query: string, documents: string[], limit: number, signal: AbortSignal): Promise<{ results: RerankResult[]; usage?: TokenUsage }>;
}

export interface WebSearchResult {
  title: string;
  url: string;
  content: string;
  score?: number;
}
export interface WebSearchRequest {
  query: string;
  limit: number;
  /** Only these sites. */
  domains?: string[];
}
export interface WebSearch {
  search(request: WebSearchRequest, signal: AbortSignal): Promise<WebSearchResult[]>;
}

export interface MediaFile {
  data: Uint8Array;
  mimeType: string;
}
export interface SpeechToText {
  transcribe(audio: MediaFile & { language?: string }, signal: AbortSignal): Promise<string>;
}
export interface TextToSpeech {
  speak(text: string, parameters: ModelParameters, signal: AbortSignal): Promise<MediaFile>;
}
export interface ImageUnderstanding {
  describe(image: MediaFile, question: string, maxOutputTokens: number, signal: AbortSignal): Promise<{ text: string; usage?: TokenUsage }>;
}
export interface ImageGeneration {
  generate(prompt: string, signal: AbortSignal): Promise<{ image: MediaFile; usage?: TokenUsage }>;
}

/** What an adapter builds for each capability. */
export interface CapabilityClients {
  chat: ChatModel;
  embedding: EmbeddingModel;
  rerank: Reranker;
  web_search: WebSearch;
  speech_to_text: SpeechToText;
  text_to_speech: TextToSpeech;
  image_understanding: ImageUnderstanding;
  image_generation: ImageGeneration;
}

export type ClientFactory<C extends Capability> = (
  provider: ProviderConfig,
  model: ModelSpec,
  parameters: ModelParameters & { dimensions: number },
) => CapabilityClients[C];

/** One vendor API: request and reply translation only. Retries, limits, fallback and usage are the runner's. */
export interface ProviderAdapter {
  key: 'required' | 'optional' | 'none';
  /** Whether an admin may register providers of this kind at an address of their own. */
  customBaseUrl: boolean;
  /** Runs next to the app: cheap to check on every status request. */
  local?: boolean;
  /** Features assumed for a model nobody described. */
  assumedFeatures: ModelFeatures;
  clients: { [C in Capability]?: ClientFactory<C> };
  /** Checks the address and the key. The model names on offer, or null when the API can't list them. */
  check(provider: ProviderConfig, signal: AbortSignal): Promise<string[] | null>;
}

/** Identifies vectors that can be compared with each other: same provider, model, size and recipe. */
export interface EmbeddingSpace {
  id: string;
  provider: string;
  model: string;
  dimensions: number;
  /** Changes when the adapter prepares texts differently, which also makes vectors incomparable. */
  version: string;
}

export function embeddingSpace(model: { provider: string; modelName: string; dimensions: number; version: string }): EmbeddingSpace {
  const { provider, modelName, dimensions, version } = model;
  return { id: `${provider}/${modelName}@${dimensions}#${version}`, provider, model: modelName, dimensions, version };
}
