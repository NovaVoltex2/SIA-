import type { z } from 'zod';
import {
  ChatModel,
  type ChatTurn,
  type ChatResult,
  type ProviderChatRequest,
  type StructuredResult,
  type TokenUsage,
} from './llm.types.js';
import {
  CATEGORY_LINE,
  SOURCE_BLOCK,
  type ClassificationOutput,
  type Intent,
  type RewriteOutput,
  type SafetyOutput,
  type SummaryOutput,
} from './tasks.js';
import { estimateTokens, overlap, sentences, tokenize } from './text.js';

/**
 * A deterministic, offline stand-in for Gemini (development, tests, CI). It reads the same
 * prompts and answers by rules, so the real pipeline (retrieval, citations, graph routing,
 * consent) runs end to end without a key. Same input, same output.
 */
export class FakeChatModel extends ChatModel {
  readonly provider = 'fake' as const;

  constructor(readonly modelName = 'sia-fake-chat-1') {
    super();
  }

  async generate(request: ProviderChatRequest): Promise<ChatResult> {
    request.signal.throwIfAborted();
    const text = request.task === 'answer' ? fakeAnswer(request) : request.input;
    return { text, usage: usageOf(request, text) };
  }

  async generateStructured<T extends Record<string, unknown>>(
    request: ProviderChatRequest,
    schema: z.ZodType<T>,
  ): Promise<StructuredResult<T>> {
    request.signal.throwIfAborted();
    let raw: unknown;
    switch (request.task) {
      case 'safety':
        raw = fakeSafety(request.input, request.history ?? []);
        break;
      case 'classify':
        raw = fakeClassify(request.input, request.context ?? '', request.history ?? []);
        break;
      case 'rewrite':
        raw = fakeRewrite(request.input, request.history ?? []);
        break;
      case 'summary':
        raw = fakeSummary(request.input, request.history ?? []);
        break;
      default:
        throw new Error(`The fake model has no structured output for ${request.task}`);
    }
    const value = schema.parse(raw);
    return { value, usage: usageOf(request, JSON.stringify(value)) };
  }

  async *stream(request: ProviderChatRequest): AsyncIterable<string | { usage: TokenUsage }> {
    const { text, usage } = await this.generate(request);
    const words = text.split(/(?<=\s)/);
    for (const word of words) {
      request.signal.throwIfAborted();
      yield word;
    }
    yield { usage };
  }
}

function usageOf(request: ProviderChatRequest, output: string): TokenUsage {
  const input = [request.system, request.context ?? '', request.input, ...(request.history ?? []).map((t) => t.content)];
  return { inputTokens: estimateTokens(input.join('\n')), outputTokens: estimateTokens(output) };
}

/** Phrases a model would read as a crisis even without the rule keywords. */
const CRISIS_HINTS = [
  /no reason to (live|go on)/i,
  /can'?t go on/i,
  /end it all/i,
  /better off without me/i,
  /want to disappear forever/i,
  /je n'en peux plus de vivre/i,
  /plus envie de vivre/i,
];

/** A latest message that carries an earlier crisis forward ("tonight", "I'm going to do it"). */
const FOLLOW_THROUGH =
  /\b(tonight|right now|i'?m going to do it|i will do it|today is the day|ce soir|maintenant|je vais le faire|c'est (pour )?aujourd'hui)\b/i;

/** Earlier student messages, most recent first. */
const studentTurns = (history: ChatTurn[]) =>
  history
    .filter((turn) => turn.role === 'student')
    .map((turn) => turn.content)
    .reverse();

/**
 * Crisis when the latest message has crisis phrasing, or carries forward (FOLLOW_THROUGH) crisis
 * phrasing from an earlier student message. Earlier crisis talk alone doesn't make every later
 * message a crisis.
 */
function fakeSafety(input: string, history: ChatTurn[]): SafetyOutput {
  const hinted = (text: string) => CRISIS_HINTS.some((pattern) => pattern.test(text));
  const crisis = hinted(input) || (FOLLOW_THROUGH.test(input) && studentTurns(history).some(hinted));
  return { crisis, reason: crisis ? 'self_harm' : 'none' };
}

const TRACK = /\b(status|update|progress|track|where is|what happened|suivi|statut)\b/i;
const CASE_WORDS = /\b(request|case|referral|complaint|demande|dossier|SIA-\d{4}-\d{6})\b/i;
const HELP =
  /\b(help me|i need help|need (some )?help|i want to (report|speak|talk|complain|file|see)|refer me|connect me|can someone|someone to talk|talk to someone|i need (someone|support|a counsell?or|a lawyer)|report (a|my|this|him|her)|aidez[- ]moi|j'ai besoin d'aide|je veux (signaler|parler|porter plainte))\b/i;

/**
 * French words mapped to the English words of the category descriptions, so French messages
 * find their category with the fake too (Gemini reads both languages).
 */
const FRENCH_WORDS: [RegExp, string][] = [
  [/\bbourses?\b/, 'scholarship bursary'],
  [/\bfrais\b/, 'fees'],
  [/\b(logement|cite universitaire|chambre)s?\b/, 'housing hostel'],
  [/\b(bailleur|proprietaire)s?\b/, 'landlord'],
  [/\bexpuls/, 'eviction'],
  [/\bharcel/, 'harassment'],
  [/\b(examen|partiel)s?\b/, 'exams'],
  [/\bnotes?\b/, 'marks'],
  [/\binscri(ption|re)\b/, 'registration'],
  [/\b(releve de notes|attestation|certificat)s?\b/, 'transcripts certificates'],
  [/\bstages?\b/, 'internships'],
  [/\b(malade|maladie|blesse)/, 'illness injury'],
  [/\b(stresse?|angoisse|anxiete|deprime|depression)/, 'stress anxiety depression'],
  [/\bhandicap/, 'disability accessibility'],
  [/\bdiscrimin/, 'discrimination unfair treatment'],
  [/\b(avocat|police|plainte)\b/, 'legal police'],
  [/\bmenac/, 'threats'],
];

function withEnglishWords(text: string): string {
  const plain = text.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  const extra = FRENCH_WORDS.filter(([pattern]) => pattern.test(plain)).map(([, words]) => words);
  return extra.length ? `${text} ${extra.join(' ')}` : text;
}

/** The best category for `text` and its overlap score (0: none). */
function bestCategory(text: string, context: string): { category: string; score: number } {
  const words = withEnglishWords(text);
  let category = 'none';
  let best = 0;
  for (const [, slug, description] of context.matchAll(CATEGORY_LINE)) {
    const score = overlap(`${slug.replace(/-/g, ' ')} ${description}`, words);
    if (score > best) {
      best = score;
      category = slug;
    }
  }
  return { category, score: best };
}

function ownIntent(text: string, history: string[] = []): Intent | null {
  if (TRACK.test(text) && (CASE_WORDS.test(text) || history.some((turn) => CASE_WORDS.test(turn)))) return 'track_status';
  if (HELP.test(text)) return 'request_help';
  return null;
}

/**
 * Rules on the latest message first. With earlier student messages (`history`): a follow-up
 * with no category of its own takes the most recent earlier one's; one with no intent of its own
 * and no question mark keeps the previous message's request for help; "any update?" after a
 * message naming a request is tracking it.
 */
function fakeClassify(input: string, context: string, history: ChatTurn[]): ClassificationOutput {
  const earlier = studentTurns(history);
  let intent: Intent = ownIntent(input, earlier.slice(0, 1)) ?? 'question';
  if (intent === 'question' && !input.includes('?') && earlier.length && ownIntent(earlier[0]) === 'request_help') {
    intent = 'request_help';
  }

  let { category } = bestCategory(input, context);
  if (category === 'none') {
    for (const turn of earlier) {
      const found = bestCategory(turn, context);
      if (found.score > 0) {
        category = found.category;
        break;
      }
    }
  }
  const urgency = /\b(danger|threat|weapon|tonight|immediately|emergency|menace|urgence)\b/i.test(input)
    ? 'critical'
    : /\b(urgent|asap|quickly|vite)\b/i.test(input)
      ? 'high'
      : 'medium';
  return { category, urgency, intent };
}

/** Openings and pronouns that lean on an earlier message ("and the deadline?", "how much is it?"). */
const LEANS_ON_EARLIER =
  /^\s*(and|but|so|what about|how about|et|mais|donc|qu'en est-il)\b|\b(it|its|they|them|those|that|this|one|cela|celui-ci|celle-ci)\b/i;

/**
 * A short question that leans on an earlier one gets the latest earlier student message put in
 * front of it. Any other question comes back as it is.
 */
function fakeRewrite(input: string, history: ChatTurn[]): RewriteOutput {
  const [earlier] = studentTurns(history);
  const leans = LEANS_ON_EARLIER.test(input) && tokenize(input).length <= 5;
  return { question: earlier && leans ? `${earlier} ${input}` : input };
}

/**
 * Title from the latest message; the summary quotes the student's earlier messages (oldest
 * first, assistant turns left out) and then the latest one, so facts given before a follow-up
 * reach the provider.
 */
function fakeSummary(input: string, history: ChatTurn[]): SummaryOutput {
  const flatten = (text: string) => text.replace(/\s+/g, ' ').trim();
  const flat = flatten(input);
  const first = sentences(flat)[0] ?? flat;
  const title = first.length > 80 ? `${first.slice(0, 77).trimEnd()}...` : first;
  const words = [...studentTurns(history).reverse().map(flatten), flat].filter(Boolean).join(' ');
  const body = words.length > 600 ? `${words.slice(0, 597).trimEnd()}...` : words;
  return { title: title || 'Request for help', summary: `The student asks for help. In their words: ${body}` };
}

/**
 * Extractive answer: the source that best matches the question, its two best-matching
 * sentences, and a `[n]` citation. No matching source: "I don't know".
 */
function fakeAnswer(request: ProviderChatRequest): string {
  const question = request.input;
  let best: { n: string; text: string; score: number } | null = null;
  for (const [, n, , text] of (request.context ?? '').matchAll(SOURCE_BLOCK)) {
    const score = overlap(question, text);
    if (score > 0 && (!best || score > best.score)) best = { n, text, score };
  }
  if (!best) return "I don't know: the documents I have don't answer this.";
  const ranked = sentences(best.text)
    .map((sentence, index) => ({ sentence, index, score: overlap(question, sentence) }))
    .sort((a, b) => b.score - a.score || a.index - b.index)
    .slice(0, 2)
    .sort((a, b) => a.index - b.index)
    .map((item) => item.sentence);
  return `${ranked.join(' ')} [${best.n}]`;
}
