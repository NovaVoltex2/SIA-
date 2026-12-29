import { z } from 'zod';
import { CAPABILITIES, EFFORTS, STRUCTURED_OUTPUT_MODES } from './ai.types.js';
import { MAX_DIMENSIONS } from './compatibility.js';

export const providerNameSchema = z.string().regex(/^[a-z0-9][a-z0-9-]{0,39}$/, 'must be lowercase letters, digits and dashes');
export const capabilitySchema = z.enum(CAPABILITIES);

const tokens = z.number().int().min(1).max(10_000_000);
const usd = z.number().min(0).max(100_000);
const modelName = z.string().trim().min(1).max(200);

const modelSpecSchema = z.strictObject({
  name: modelName,
  capabilities: z.array(capabilitySchema).min(1),
  features: z
    .strictObject({
      streaming: z.boolean().optional(),
      structuredOutput: z.enum(STRUCTURED_OUTPUT_MODES).optional(),
      toolCalling: z.boolean().optional(),
      vision: z.boolean().optional(),
      contextTokens: tokens.optional(),
      maxOutputTokens: tokens.optional(),
      reasoningTokens: z.number().int().min(0).max(1_000_000).optional(),
      dimensions: z.array(z.number().int().min(8).max(MAX_DIMENSIONS)).min(1).max(20).optional(),
    })
    .optional(),
  /** USD. Costs are only estimated for models with a price. */
  price: z.strictObject({ inputPerMillion: usd.optional(), outputPerMillion: usd.optional(), perRequest: usd.optional() }).optional(),
});

export const saveProviderSchema = z.strictObject({
  adapter: z.string().min(1).max(40).optional(),
  label: z.string().trim().min(1).max(80).optional(),
  /** No user, password or query: a key in a URL ends up in logs. */
  baseUrl: z
    .url({ protocol: /^https?$/ })
    .max(300)
    .refine((value) => {
      const { username, password, search, hash } = new URL(value);
      return !username && !password && !search && !hash;
    }, "can't hold credentials or a query")
    .optional(),
  enabled: z.boolean().optional(),
  apiKey: z.string().trim().min(1).max(500).nullable().optional(),
  timeoutMs: z.number().int().min(1000).max(600_000).nullable().optional(),
  maxConcurrency: z.number().int().min(1).max(200).nullable().optional(),
  requestsPerMinute: z.number().int().min(1).max(100_000).nullable().optional(),
  models: z.array(modelSpecSchema).max(50).optional(),
});
export type SaveProviderInput = z.infer<typeof saveProviderSchema>;

/** The knobs an admin can set on a model in use. Dimensions and threshold belong to re-indexing. */
const targetSchema = z.strictObject({
  provider: providerNameSchema,
  model: modelName,
  parameters: z
    .strictObject({
      temperature: z.number().min(0).max(2).optional(),
      maxOutputTokens: z.number().int().min(64).max(100_000).optional(),
      effort: z.enum(EFFORTS).optional(),
      voice: z.string().trim().min(1).max(80).optional(),
    })
    .optional(),
});

export const saveRouteSchema = targetSchema.extend({ fallbacks: z.array(targetSchema).max(3).default([]) });
export type SaveRouteInput = z.infer<typeof saveRouteSchema>;

export const usageQuerySchema = z.strictObject({ days: z.coerce.number().int().min(1).max(366).default(30) });
export type UsageQuery = z.infer<typeof usageQuerySchema>;
