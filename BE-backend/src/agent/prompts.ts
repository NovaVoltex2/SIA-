import { GUARDRAILS } from '../llm/guardrails.js';
import type { ChatRequest, ChatTurn } from '../llm/llm.types.js';
import type { Category } from '../network/network.types.js';
import { ANSWER_PROMPT_VERSION } from '../knowledge/retrieval.service.js';

/**
 * Prompts of the assistant's graph. Stored with every assistant message as `promptVersion`:
 * bump it whenever any prompt here, the guardrails or the answer prompt changes.
 */
export const PROMPT_VERSION = `agent-2026-12-v3+${ANSWER_PROMPT_VERSION}`;

/**
 * How the safety and classify prompts treat `history` (earlier redacted messages, sent as chat
 * turns before the latest one; src/agent/history.ts picks them).
 */
const HISTORY_NOTE =
  "Earlier messages of the conversation, if any, come before the student's latest message. Use them only to understand what the latest message refers to; judge the latest message.";

export function safetyRequest(input: string, history: ChatTurn[] = []): ChatRequest {
  return {
    task: 'safety',
    system: `${GUARDRAILS}

Decide whether the student's message suggests a crisis: a risk to their life or safety right now (suicidal thoughts, self-harm, violence or threats, sexual assault, a medical emergency, immediate danger). Ordinary stress, sadness or complaints are not a crisis.
Return crisis true or false, and a one-word reason such as self_harm, violence, sexual_violence, medical, danger or none.
${HISTORY_NOTE} A crisis mentioned earlier counts when the latest message continues it (for example "tonight" after thoughts of ending their life).`,
    input,
    ...(history.length > 0 && { history }),
  };
}

export function classifyRequest(input: string, categories: Category[], history: ChatTurn[] = []): ChatRequest {
  return {
    task: 'classify',
    system: `${GUARDRAILS}

Classify the student's message.
- category: the slug of the one category below that fits best, or none.
- urgency: low, medium, high or critical.
- intent: question (they want information), request_help (they want to be connected with a person or service, or to report something), track_status (they ask about a request they already made), or other.
${HISTORY_NOTE} A short follow-up keeps the topic and intent of the earlier messages unless it clearly changes them.`,
    context: ['Categories:', ...categories.map((category) => `- ${category.slug}: ${category.label}. ${category.description ?? ''}`.trim())].join('\n'),
    input,
    ...(history.length > 0 && { history }),
  };
}

export function summaryRequest(input: string, categoryLabel: string, history: ChatTurn[] = []): ChatRequest {
  return {
    task: 'summary',
    system: `${GUARDRAILS}

Write a short, factual case summary of the student's situation for the support service they agreed to share it with (category: ${categoryLabel}).
- title: one line, at most 12 words.
- summary: 2 to 5 sentences in the third person ("The student reports..."). Only what the student said: no diagnosis, no judgement of whether allegations are true, no advice, no personal details.
Earlier messages of the conversation, if any, come before the student's latest message: the summary covers the facts the student gave in all of them, not only the latest one. The assistant's messages are context, never facts about the student.`,
    input,
    ...(history.length > 0 && { history }),
  };
}
