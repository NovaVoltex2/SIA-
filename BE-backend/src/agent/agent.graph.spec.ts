import { MemorySaver } from '@langchain/langgraph';
import { buildAgentGraph, type AgentTools, type Classification, type TurnContext } from './agent.graph.js';
import { newTurnInput, runAgent } from './agent.runner.js';
import { FakeChatModel } from '../llm/fake-chat.model.js';
import { FakeEmbeddingModel } from '../llm/fake-embedding.model.js';
import type { LlmSettings } from '../llm/llm.config.js';
import { LlmService } from '../llm/llm.service.js';
import type { Category } from '../network/network.types.js';
import { checkSafety, classifyMessage } from './classification.js';
import { historySettings, selectHistory } from './history.js';

function fakeTools(over: Partial<Classification> = {}, crisis = false) {
  const calls: string[] = [];
  const tools: AgentTools = {
    safetyCheck: async () => (crisis ? { crisis: true, reason: 'self_harm', source: 'rules' } : { crisis: false }),
    escalateCrisis: async () => {
      calls.push('escalate');
      return { ref: 'SIA-2026-000001' };
    },
    classify: async () => ({ category: 'housing', sensitive: false, urgency: 'medium', intent: 'question', ...over }),
    answer: async (_turn, onToken) => {
      onToken('Pay at ');
      onToken('the bursary [1]');
      return { grounded: true, text: 'Pay at the bursary [1]', citations: [{ n: 1, documentId: 'd', title: 'Fees', chunkIndex: 0, score: 0.8 }] };
    },
    trackStatus: async () => 'SIA-2026-000002: submitted',
    suggestProviders: async () => [
      { id: 'p1', name: 'Housing Office', type: 'department' },
      { id: 'p2', name: 'Legal Clinic', type: 'legal' },
    ],
    createRequest: async (_turn, input) => {
      calls.push(`create:${input.providerId}`);
      return { ref: 'SIA-2026-000003', requestId: 'r1', referralId: 'f1', providerName: 'Housing Office' };
    },
    scheduleFollowUp: async (_turn, request) => {
      calls.push(`follow_up:${request.ref}`);
    },
    shareRequest: async (_turn, _request, scopes, summary) => {
      calls.push(`share:${scopes.join('+')}${summary ? `:${summary}` : ''}`);
    },
    cancelReferral: async (_turn, _request, actor) => {
      calls.push(`cancel:${actor}`);
    },
    text: (key, _language, values) => `${key}${values ? ` ${JSON.stringify(values)}` : ''}`,
  };
  return { tools, calls };
}

const turn: TurnContext = { conversationId: 'c1', studentId: 's1', messageId: 'm1', text: 'hello', language: 'en' };
let thread = 0;
const nextThread = () => `t${thread++}`;

describe('agent graph routing', () => {
  it('stops at crisis guidance and escalates, with no further automation', async () => {
    const { tools, calls } = fakeTools({ intent: 'request_help' }, true);
    const graph = buildAgentGraph(tools, new MemorySaver());
    const result = await runAgent(graph, nextThread(), newTurnInput(turn));
    expect(result.reply).toMatchObject({ kind: 'crisis', text: 'crisis', requestRef: 'SIA-2026-000001' });
    expect(result.waiting).toBeNull();
    expect(calls).toEqual(['escalate']);
  });

  it('answers questions from knowledge, streaming the tokens', async () => {
    const graph = buildAgentGraph(fakeTools().tools, new MemorySaver());
    const tokens: string[] = [];
    const result = await runAgent(graph, nextThread(), newTurnInput(turn), (text) => tokens.push(text));
    expect(tokens.join('')).toBe('Pay at the bursary [1]');
    expect(result.reply).toMatchObject({ kind: 'answer', citations: [expect.objectContaining({ documentId: 'd' })] });
  });

  it('reports request statuses', async () => {
    const graph = buildAgentGraph(fakeTools({ intent: 'track_status' }).tools, new MemorySaver());
    expect((await runAgent(graph, nextThread(), newTurnInput(turn))).reply).toMatchObject({ kind: 'status' });
  });

  it('asks for a category when a request for help has none', async () => {
    const graph = buildAgentGraph(fakeTools({ intent: 'request_help', category: null }).tools, new MemorySaver());
    expect((await runAgent(graph, nextThread(), newTurnInput(turn))).reply).toMatchObject({ kind: 'clarify' });
  });

  it('waits for consent, then files and shares the request (low sensitivity)', async () => {
    const { tools, calls } = fakeTools({ intent: 'request_help' });
    const graph = buildAgentGraph(tools, new MemorySaver());
    const id = nextThread();
    const offered = await runAgent(graph, id, newTurnInput(turn));
    expect(offered.reply).toMatchObject({ kind: 'consent_request', waitingFor: 'consent' });
    expect(offered.waiting).toMatchObject({ type: 'consent', providers: [{ id: 'p1' }, { id: 'p2' }] });
    expect(calls).toEqual([]);

    const done = await runAgent(graph, id, {
      resume: { decision: 'accept', providerId: 'p1', scopes: ['share_summary', 'share_contact'] },
    });
    expect(done.reply).toMatchObject({ kind: 'request_shared', requestRef: 'SIA-2026-000003' });
    expect(done.waiting).toBeNull();
    expect(calls).toEqual(['create:p1', 'follow_up:SIA-2026-000003', 'share:share_summary+share_contact']);
  });

  it('creates nothing when consent is declined, or names a provider that was not offered', async () => {
    const { tools, calls } = fakeTools({ intent: 'request_help' });
    const graph = buildAgentGraph(tools, new MemorySaver());
    const a = nextThread();
    await runAgent(graph, a, newTurnInput(turn));
    expect((await runAgent(graph, a, { resume: { decision: 'decline' } })).reply).toMatchObject({ kind: 'request_not_shared' });
    const b = nextThread();
    await runAgent(graph, b, newTurnInput(turn));
    await runAgent(graph, b, { resume: { decision: 'accept', providerId: 'someone-else' } });
    expect(calls).toEqual([]);
    // An implicit decline (the student moved on) ends quietly.
    const c = nextThread();
    await runAgent(graph, c, newTurnInput(turn));
    expect((await runAgent(graph, c, { resume: { decision: 'decline', implicit: true } })).reply).toBeNull();
  });

  it('pauses sensitive requests for staff approval, then shares the approved summary', async () => {
    const { tools, calls } = fakeTools({ intent: 'request_help', sensitive: true });
    const graph = buildAgentGraph(tools, new MemorySaver());
    const id = nextThread();
    await runAgent(graph, id, newTurnInput(turn));
    const created = await runAgent(graph, id, { resume: { decision: 'accept', providerId: 'p2' } });
    expect(created.reply).toMatchObject({ kind: 'request_created', waitingFor: 'staff_approval' });
    expect(created.waiting).toMatchObject({ type: 'staff_approval', ref: 'SIA-2026-000003' });
    expect(calls).toEqual(['create:p2', 'follow_up:SIA-2026-000003']);

    const approved = await runAgent(graph, id, { resume: { decision: 'approve', staffId: 'o1', summary: 'Edited' } });
    expect(approved.reply).toMatchObject({ kind: 'request_shared' });
    expect(calls).toEqual(['create:p2', 'follow_up:SIA-2026-000003', 'share:share_summary:Edited']);
  });

  it('cancels the referral when staff reject the summary', async () => {
    const { tools, calls } = fakeTools({ intent: 'request_help', sensitive: true });
    const graph = buildAgentGraph(tools, new MemorySaver());
    const id = nextThread();
    await runAgent(graph, id, newTurnInput(turn));
    await runAgent(graph, id, { resume: { decision: 'accept', providerId: 'p1' } });
    const rejected = await runAgent(graph, id, { resume: { decision: 'reject', staffId: 'o1' } });
    expect(rejected.reply).toMatchObject({ kind: 'request_not_shared' });
    expect(calls).toEqual(['create:p1', 'follow_up:SIA-2026-000003', 'cancel:o1']);
  });
});

describe('agent graph with conversation history', () => {
  const settings: LlmSettings = {
    provider: 'fake',
    chatModel: 'sia-fake-chat-1',
    embeddingModel: 'sia-fake-embedding-1',
    dimensions: 64,
    timeoutMs: 5000,
    maxOutputTokens: 256,
    maxInputTokens: 6000,
    turnTokenBudget: 20_000,
    ragMinScore: 0.6,
  };
  const now = new Date();
  const categories: Category[] = [
    { slug: 'housing', label: 'Housing', description: 'Hostels, landlords, eviction.', sensitivity: 'low', defaultUrgency: 'low', active: true, createdAt: now, updatedAt: now },
  ];

  /** The graph's stubs, but safety and classify are the real steps on the fake model. */
  function withRealClassifier() {
    const llm = new LlmService(new FakeChatModel(), new FakeEmbeddingModel(64), settings);
    const { tools } = fakeTools();
    const seen: TurnContext[] = [];
    tools.safetyCheck = (current) => checkSafety(llm, { text: current.text, history: current.history });
    tools.classify = (current) => {
      seen.push(current);
      return classifyMessage(llm, { text: current.text, history: current.history }, categories);
    };
    return { tools, seen };
  }

  it('classifies a second turn with the first one', async () => {
    const { tools, seen } = withRealClassifier();
    const graph = buildAgentGraph(tools, new MemorySaver());
    const id = nextThread();

    const first = await runAgent(graph, id, newTurnInput({ ...turn, messageId: 'm1', text: 'I need help please.' }));
    expect(first.reply).toMatchObject({ kind: 'clarify' });

    // AgentService builds `history` from the stored conversation (redacted) when the turn starts.
    const history = selectHistory(
      [
        { role: 'student', kind: 'text', content: 'I need help please.' },
        { role: 'assistant', kind: 'clarify', content: first.reply!.text },
      ],
      historySettings(6, settings),
      (text) => text,
    );
    const second = await runAgent(graph, id, newTurnInput({ ...turn, messageId: 'm2', text: 'It is about my landlord.', history }));
    expect(seen.at(-1)?.history).toEqual(history);
    expect(second.reply).toMatchObject({ kind: 'consent_request', waitingFor: 'consent' });
    expect(second.waiting).toMatchObject({ type: 'consent', category: 'housing' });

    // The same message with no history is a question, answered from knowledge.
    const alone = await runAgent(graph, nextThread(), newTurnInput({ ...turn, messageId: 'm3', text: 'It is about my landlord.' }));
    expect(alone.reply).toMatchObject({ kind: 'answer' });
  });

  it('routes a follow-up that carries an earlier crisis forward to crisis guidance', async () => {
    const { tools } = withRealClassifier();
    const graph = buildAgentGraph(tools, new MemorySaver());
    const text = "I'm going to do it tonight.";
    const history = [{ role: 'student' as const, content: 'Everyone would be better off without me.' }];
    expect((await runAgent(graph, nextThread(), newTurnInput({ ...turn, text }))).reply?.kind).not.toBe('crisis');
    expect((await runAgent(graph, nextThread(), newTurnInput({ ...turn, text, history }))).reply).toMatchObject({ kind: 'crisis' });
  });
});
