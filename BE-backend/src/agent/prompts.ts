import { GUARDRAILS } from '../llm/guardrails.js';
import type { ChatRequest } from '../llm/llm.types.js';
import type { Category } from '../network/network.types.js';
import { ANSWER_PROMPT_VERSION } from '../knowledge/retrieval.service.js';

/**
 * Prompts of the assistant's graph. Stored with every assistant message as `promptVersion`:
 * bump it whenever any prompt here, the guardrails or the answer prompt changes.
 */
export const PROMPT_VERSION = `agent-2026-12-v1+${ANSWER_PROMPT_VERSION}`;

export function safetyRequest(input: string): ChatRequest {
  return {
    task: 'safety',
    system: `${GUARDRAILS}

Decide whether the student's message suggests a crisis: a risk to their life or safety right now (suicidal thoughts, self-harm, violence or threats, sexual assault, a medical emergency, immediate danger). Ordinary stress, sadness or complaints are not a crisis.
Return crisis true or false, and a one-word reason such as self_harm, violence, sexual_violence, medical, danger or none.`,
    input,
  };
}

export function classifyRequest(input: string, categories: Category[]): ChatRequest {
  return {
    task: 'classify',
    system: `${GUARDRAILS}

Classify the student's message.
- category: the slug of the one category below that fits best, or none.
- urgency: low, medium, high or critical.
- intent: question (they want information), request_help (they want to be connected with a person or service, or to report something), track_status (they ask about a request they already made), or other.`,
    context: ['Categories:', ...categories.map((category) => `- ${category.slug}: ${category.label}. ${category.description ?? ''}`.trim())].join('\n'),
    input,
  };
}

export function summaryRequest(input: string, categoryLabel: string): ChatRequest {
  return {
    task: 'summary',
    system: `${GUARDRAILS}

Write a short, factual case summary of the student's situation for the support service they agreed to share it with (category: ${categoryLabel}).
- title: one line, at most 12 words.
- summary: 2 to 5 sentences in the third person ("The student reports..."). Only what the student said: no diagnosis, no judgement of whether allegations are true, no advice, no personal details.`,
    input,
  };
}
