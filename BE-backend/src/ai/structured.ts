import { z } from 'zod';
import { ProviderError } from './provider-error.js';

/** Keywords that strict structured output modes may refuse. The reply is checked against them here instead. */
const LIMITS = new Set(['$schema', 'minLength', 'maxLength', 'minimum', 'maximum', 'exclusiveMinimum', 'exclusiveMaximum', 'minItems', 'maxItems', 'pattern', 'format', 'default']);

export function jsonSchema(schema: z.ZodType): Record<string, unknown> {
  const { $schema: _, ...rest } = z.toJSONSchema(schema) as Record<string, unknown>;
  return rest;
}

/** The schema without length and range limits. Property names are kept, even one called `format`. */
export function portableSchema(schema: z.ZodType): Record<string, unknown> {
  const strip = (node: unknown, names: boolean): unknown => {
    if (Array.isArray(node)) return node.map((item) => strip(item, false));
    if (!node || typeof node !== 'object') return node;
    return Object.fromEntries(
      Object.entries(node)
        .filter(([key]) => names || !LIMITS.has(key))
        .map(([key, value]) => [key, strip(value, !names && (key === 'properties' || key === '$defs'))]),
    );
  };
  return strip(jsonSchema(schema), false) as Record<string, unknown>;
}

/** Tells the model the full schema, limits included. */
export function withSchemaPrompt(system: string, schema: z.ZodType): string {
  return `${system}\n\nReply with JSON only, matching this JSON schema:\n${JSON.stringify(jsonSchema(schema))}`;
}

/** The value in a reply, tolerating a Markdown fence around it. */
export function parseStructured<T>(text: string, schema: z.ZodType<T>, provider: string): T {
  const body = /^\s*```(?:json)?\s*([\s\S]*?)\s*```\s*$/.exec(text)?.[1] ?? text;
  try {
    return schema.parse(JSON.parse(body));
  } catch {
    throw new ProviderError('bad_response', provider, { message: `${provider} did not return the JSON asked for` });
  }
}
