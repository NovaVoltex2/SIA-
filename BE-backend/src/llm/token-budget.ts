import { LlmBudgetExceededError } from './llm.types.js';

/**
 * Estimated tokens one chat turn may spend across all its model calls (LLM_TURN_TOKEN_BUDGET).
 * A call reserves its worst case (input + max output) first and is refused when that doesn't
 * fit; afterwards the reservation is replaced by what the call really used.
 */
export class TokenBudget {
  private used = 0;

  constructor(readonly limit: number) {}

  get spent() {
    return this.used;
  }

  get remaining() {
    return Math.max(0, this.limit - this.used);
  }

  /** Returns a function that settles the reservation with the real usage. */
  reserve(task: string, tokens: number): (actual: number) => void {
    if (this.used + tokens > this.limit) throw new LlmBudgetExceededError(task);
    this.used += tokens;
    let settled = false;
    return (actual: number) => {
      if (settled) return;
      settled = true;
      this.used += actual - tokens;
    };
  }
}
