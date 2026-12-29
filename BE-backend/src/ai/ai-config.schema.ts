import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { SchemaTypes } from 'mongoose';
import type { ModelParameters, ModelSpec, RouteTarget } from './ai.types.js';

/** `ai_providers`: what a super admin changed on a preset, or a provider they registered. */
@Schema({ collection: 'ai_providers', versionKey: false })
export class AiProviderEntity {
  /** The provider's name. */
  @Prop({ type: String })
  _id: string;

  /** Registered providers only; presets keep theirs. */
  @Prop({ type: String })
  adapter?: string;

  @Prop({ type: String })
  label?: string;

  @Prop({ type: String })
  baseUrl?: string;

  @Prop({ type: Boolean })
  enabled?: boolean;

  /** Encrypted (FieldEncryptionService, bound to the provider's name). Never leaves the server. */
  @Prop({ type: String })
  apiKey?: string;

  @Prop({ type: Number })
  timeoutMs?: number;

  @Prop({ type: Number })
  maxConcurrency?: number;

  @Prop({ type: Number })
  requestsPerMinute?: number;

  /** Added to the preset's; the same name replaces it. */
  @Prop({ type: [SchemaTypes.Mixed], default: undefined })
  models?: ModelSpec[];

  @Prop({ type: String, required: true })
  updatedBy: string;

  @Prop({ type: Date, required: true })
  updatedAt: Date;
}
export const AiProviderSchema = SchemaFactory.createForClass(AiProviderEntity);

/**
 * `llm_model`: at most one row per capability, the route a super admin picked. No row: the
 * environment's default. (The name is from when only the chat provider could be switched.)
 */
@Schema({ collection: 'llm_model', versionKey: false })
export class AiRouteEntity {
  /** The capability. */
  @Prop({ type: String })
  _id: string;

  @Prop({ type: String, required: true })
  provider: string;

  /** Unset (rows from before models could be picked): the provider's default. */
  @Prop({ type: String })
  model?: string;

  @Prop({ type: SchemaTypes.Mixed })
  parameters?: ModelParameters;

  @Prop({ type: [SchemaTypes.Mixed], default: undefined })
  fallbacks?: RouteTarget[];

  @Prop({ type: String, required: true })
  updatedBy: string;

  @Prop({ type: Date, required: true })
  updatedAt: Date;
}
export const AiRouteSchema = SchemaFactory.createForClass(AiRouteEntity);

/** `ai_usage`: counters per day, capability, provider, model and task. No content, no user. */
@Schema({ collection: 'ai_usage', versionKey: false })
export class AiUsageEntity {
  /** UTC, `YYYY-MM-DD`. */
  @Prop({ type: String, required: true })
  day: string;

  @Prop({ type: String, required: true })
  capability: string;

  @Prop({ type: String, required: true })
  provider: string;

  @Prop({ type: String, required: true })
  model: string;

  @Prop({ type: String, required: true })
  task: string;

  @Prop({ type: Number, default: 0 })
  requests: number;

  @Prop({ type: Number, default: 0 })
  failures: number;

  /** Failures by kind (`rate_limit`, `timeout`...). */
  @Prop({ type: SchemaTypes.Mixed })
  failureKinds?: Record<string, number>;

  @Prop({ type: Number, default: 0 })
  fallbacks: number;

  @Prop({ type: Number, default: 0 })
  inputTokens: number;

  @Prop({ type: Number, default: 0 })
  outputTokens: number;

  @Prop({ type: Number, default: 0 })
  latencyMs: number;

  @Prop({ type: Number, default: 0 })
  maxLatencyMs: number;

  /** From the prices set on the model at the time. */
  @Prop({ type: Number, default: 0 })
  costUsd: number;

  /** Requests without a price: the cost above leaves them out. */
  @Prop({ type: Number, default: 0 })
  unpriced: number;
}
export const AiUsageSchema = SchemaFactory.createForClass(AiUsageEntity);
AiUsageSchema.index({ day: 1, capability: 1, provider: 1, model: 1, task: 1 }, { unique: true });
