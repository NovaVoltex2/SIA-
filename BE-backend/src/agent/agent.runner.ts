import { Command } from '@langchain/langgraph';
import type { AgentGraph, ApprovalDecision, ConsentDecision, InterruptPayload, Reply, TurnContext } from './agent.graph.js';

export interface RunResult {
  /** The reply this run produced, if any. */
  reply: Reply | null;
  /** What the graph now waits for, if it paused. */
  waiting: InterruptPayload | null;
}

/** A new turn starts from a clean state (earlier turns' outputs don't leak into routing). */
export function newTurnInput(turn: TurnContext) {
  return { turn, safety: null, classification: null, providers: [], consent: null, request: null, approval: null, reply: null };
}

/**
 * Runs the graph on a thread (a new turn, or a resume after an interrupt), passing streamed
 * tokens to `onToken`, and reads back the reply and any pending interrupt.
 */
export async function runAgent(
  graph: AgentGraph,
  threadId: string,
  input: ReturnType<typeof newTurnInput> | { resume: ConsentDecision | ApprovalDecision },
  onToken: (text: string) => void = () => undefined,
  signal?: AbortSignal,
): Promise<RunResult> {
  const config = { configurable: { thread_id: threadId } };
  const previous = ((await graph.getState(config)).values as { reply?: Reply | null } | undefined)?.reply?.id;
  // Command's node-name generic is wider than this graph's; the value is the same.
  const graphInput = ('resume' in input ? new Command({ resume: input.resume }) : input) as Parameters<AgentGraph['stream']>[0];
  const stream = await graph.stream(graphInput, { ...config, streamMode: ['custom', 'updates'], ...(signal && { signal }) });
  for await (const [mode, chunk] of stream as AsyncIterable<[string, unknown]>) {
    if (mode === 'custom' && (chunk as { type?: string }).type === 'token') onToken((chunk as { text: string }).text);
  }
  const snapshot = await graph.getState(config);
  const waiting = (snapshot.tasks.flatMap((task) => task.interrupts)[0]?.value as InterruptPayload | undefined) ?? null;
  const reply = (snapshot.values as { reply?: Reply | null }).reply ?? null;
  return { reply: reply && reply.id !== previous ? reply : null, waiting };
}
