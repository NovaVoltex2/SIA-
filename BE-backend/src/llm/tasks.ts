import { z } from 'zod';
import { URGENCIES } from '../network/network.types.js';

/**
 * The structured outputs the assistant asks for, shared by the agent (which asks) and the fake
 * model (which builds them by rules). Prompts that produce them live in src/agent/prompts.ts.
 */

/** `safety`: does the message suggest a crisis (danger to life or safety)? */
export const safetyOutputSchema = z.object({
  crisis: z.boolean(),
  /** A short label such as `self_harm`, `violence`, `medical`; never a quote from the message. */
  reason: z.string().max(60),
});
export type SafetyOutput = z.infer<typeof safetyOutputSchema>;

export const INTENTS = ['question', 'request_help', 'track_status', 'other'] as const;
export type Intent = (typeof INTENTS)[number];

/** `classify`: the network category slug (or `none`), urgency and what the student wants. */
export const classificationOutputSchema = z.object({
  category: z.string().max(60),
  urgency: z.enum(URGENCIES),
  intent: z.enum(INTENTS),
});
export type ClassificationOutput = z.infer<typeof classificationOutputSchema>;

/** `summary`: the case summary shared with a provider after consent (PII minimised). */
export const summaryOutputSchema = z.object({
  title: z.string().min(1).max(150),
  summary: z.string().min(1).max(2000),
});
export type SummaryOutput = z.infer<typeof summaryOutputSchema>;

/** `rewrite`: a follow-up question rewritten so it can be searched and answered on its own. */
export const rewriteOutputSchema = z.object({
  question: z.string().max(1000),
});
export type RewriteOutput = z.infer<typeof rewriteOutputSchema>;

/**
 * Prompt layouts the fake model reads back (and Gemini reads as plain instructions):
 * - category lists: one `- <slug>: <label>. <description>` line per category;
 * - retrieved sources: blocks starting with `[<n>] <title>` followed by the chunk text.
 */
export const CATEGORY_LINE = /^- ([a-z0-9-]+): (.*)$/gm;
export const SOURCE_BLOCK = /^\[(\d+)\] ([^\n]*)\n([\s\S]*?)(?=^\[\d+\] |(?![\s\S]))/gm;
