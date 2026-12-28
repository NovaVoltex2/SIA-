import type { MessageKind, MessageRole } from '../conversations/conversation.types.js';
import type { LlmSettings } from '../llm/llm.config.js';
import type { ChatTurn } from '../llm/llm.types.js';
import { estimateTokens } from '../llm/text.js';

/**
 * The earlier messages the safety, classify, question-rewrite and summary steps read with the student's latest one, so a
 * follow-up ("they still haven't paid") is understood with what came before ("it's about my
 * scholarship"). Built from the stored conversation when a turn starts and redacted the same way
 * as the turn's own text before it enters graph state, so checkpoints never hold the student's
 * own words. LlmService redacts `history` again before any provider sees it.
 */

export interface HistorySettings {
  /** Most recent messages kept (AGENT_CLASSIFIER_HISTORY_TURNS); 0 turns history off. */
  maxTurns: number;
  /** Estimated tokens all kept messages may use together. */
  maxTokens: number;
}

/** One earlier message longer than this is cut (its start usually says what it is about). */
export const MAX_HISTORY_TURN_TOKENS = 300;

/**
 * The history cap: a quarter of one call's input (LLM_MAX_INPUT_TOKENS) and a tenth of the turn's
 * budget (LLM_TURN_TOKEN_BUDGET), whichever is smaller. At most three calls of a turn carry it
 * (safety and classify, then the question rewrite or the summary), so a turn spends at most three
 * tenths of its budget on history and the answer keeps the rest.
 */
export function historySettings(maxTurns: number, llm: Pick<LlmSettings, 'maxInputTokens' | 'turnTokenBudget'>): HistorySettings {
  return { maxTurns, maxTokens: Math.min(Math.floor(llm.maxInputTokens / 4), Math.floor(llm.turnTokenBudget / 10)) };
}

export interface HistoryMessage {
  role: MessageRole;
  kind: MessageKind;
  content: string;
}

/**
 * Picks the history from earlier messages (oldest first, the current one excluded): the
 * student's texts and the assistant's replies (failures and consent buttons left out), each
 * redacted with `redact`, consecutive messages of one side merged (Gemini wants turns to
 * alternate), the last `maxTurns` kept, each cut to MAX_HISTORY_TURN_TOKENS, then the oldest
 * dropped until the whole fits `maxTokens`. It always starts with a student message.
 */
export function selectHistory(
  messages: readonly HistoryMessage[],
  settings: HistorySettings,
  redact: (text: string) => string,
): ChatTurn[] {
  if (settings.maxTurns <= 0 || settings.maxTokens <= 0) return [];
  const turns: ChatTurn[] = [];
  for (const message of messages) {
    const role = sideOf(message);
    if (!role) continue;
    const content = redact(message.content).trim();
    if (!content) continue;
    const last = turns.at(-1);
    if (last?.role === role) last.content = `${last.content}\n${content}`;
    else turns.push({ role, content });
  }

  const perTurn = Math.min(MAX_HISTORY_TURN_TOKENS, settings.maxTokens);
  const kept = turns.slice(-settings.maxTurns).map((turn) => ({ ...turn, content: cut(turn.content, perTurn) }));
  let total = kept.reduce((sum, turn) => sum + estimateTokens(turn.content), 0);
  while (kept.length && total > settings.maxTokens) total -= estimateTokens(kept.shift()!.content);
  while (kept[0]?.role === 'assistant') kept.shift();
  return kept;
}

function sideOf(message: HistoryMessage): ChatTurn['role'] | null {
  if (message.role === 'student') return message.kind === 'text' ? 'student' : null;
  if (message.role === 'assistant') return message.kind === 'error' ? null : 'assistant';
  return null;
}

/** The text within `tokens` (about 4 characters each), cut at a word with an ellipsis. */
function cut(text: string, tokens: number): string {
  if (estimateTokens(text) <= tokens) return text;
  const room = Math.max(0, tokens * 4 - 1);
  const slice = text.slice(0, room);
  const space = slice.lastIndexOf(' ');
  return `${(space > room / 2 ? slice.slice(0, space) : slice).trimEnd()}…`;
}
