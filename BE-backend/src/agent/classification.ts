import type { LlmCallOptions, LlmService } from '../llm/llm.service.js';
import type { ChatTurn } from '../llm/llm.types.js';
import { classificationOutputSchema, safetyOutputSchema } from '../llm/tasks.js';
import { URGENCIES, type Category, type Urgency } from '../network/network.types.js';
import type { Classification } from './agent.graph.js';
import { classifyRequest, safetyRequest } from './prompts.js';
import { detectCrisis, type SafetyVerdict } from './safety.js';

/**
 * The safety and classify steps as plain functions over LlmService, shared by AgentToolsService
 * (the graph) and the classification evaluation (`pnpm run eval:classify`), so both measure the
 * same prompts, history and category rules.
 */

export interface ClassifierInput {
  /** The latest student message, redacted. */
  text: string;
  /** Earlier messages, redacted (selectHistory). */
  history?: ChatTurn[];
}

/** Keyword rules on the latest message, then the model with the history. Model errors propagate. */
export async function checkSafety(llm: LlmService, input: ClassifierInput, options: LlmCallOptions = {}): Promise<SafetyVerdict> {
  const rules = detectCrisis(input.text);
  if (rules.crisis) return rules;
  const verdict = await llm.structured(safetyRequest(input.text, input.history), safetyOutputSchema, options);
  return verdict.crisis ? { crisis: true, reason: verdict.reason, source: 'model' } : { crisis: false };
}

/** The category (active ones only), urgency and intent; a category's default urgency is a floor. */
export async function classifyMessage(
  llm: LlmService,
  input: ClassifierInput,
  categories: Category[],
  options: LlmCallOptions = {},
): Promise<Classification> {
  const result = await llm.structured(classifyRequest(input.text, categories, input.history), classificationOutputSchema, options);
  const category = categories.find((item) => item.slug === result.category);
  return {
    category: category?.slug ?? null,
    ...(category && { categoryLabel: category.label }),
    sensitive: !!category && category.sensitivity !== 'low',
    // As for requests filed by hand.
    urgency: category ? higher(result.urgency, category.defaultUrgency) : result.urgency,
    intent: result.intent,
  };
}

export function higher(a: Urgency, b: Urgency): Urgency {
  return URGENCIES.indexOf(a) >= URGENCIES.indexOf(b) ? a : b;
}
