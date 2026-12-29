import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { AiService } from '../ai/ai.service.js';
import { GUARDRAILS } from '../llm/guardrails.js';
import type { LlmSettings } from '../llm/llm.config.js';
import { LlmService, type LlmCallOptions } from '../llm/llm.service.js';
import { LLM_SETTINGS } from '../llm/llm.tokens.js';
import type { ChatRequest, ChatTurn } from '../llm/llm.types.js';
import { rewriteOutputSchema } from '../llm/tasks.js';
import { KnowledgeChunksRepository, type ChunkHit } from './knowledge-chunks.repository.js';
import type { KnowledgeSearchInput } from './knowledge.schemas.js';
import { chunkEmbeddingText, type KnowledgeLanguage } from './knowledge.types.js';
import { chunkHitView } from './knowledge.views.js';

/** Bump when the answer or rewrite prompt changes; stored with every answer. */
export const ANSWER_PROMPT_VERSION = 'answer-2026-12-v2';

export interface RetrievalOptions {
  institution?: string;
  language?: KnowledgeLanguage;
  k?: number;
}

export interface AnswerOptions extends RetrievalOptions, LlmCallOptions {
  /**
   * Earlier messages of the conversation, redacted (src/agent/history.ts). With any, the question
   * is first rewritten to stand on its own (`standaloneQuestion`).
   */
  history?: ChatTurn[];
}

/** A source an answer relies on, as shown to students. */
export interface Citation {
  /** The `[n]` marker in the answer. */
  n: number;
  documentId: string;
  title: string;
  chunkIndex: number;
  page?: number;
  heading?: string;
  score: number;
}

export interface GroundedAnswer {
  /** False when nothing relevant was found or the model could not answer from the sources. */
  grounded: boolean;
  answer: string;
  citations: Citation[];
}

/** What a student is told when the documents don't answer (plan §5.2: "I don't know" plus human contact). */
export const NO_ANSWER = {
  en: "I don't know: the verified documents I have don't answer this. I can connect you with a person: tell me you'd like help and I'll suggest a verified support service, or browse the directory of services in the app.",
  fr: "Je ne sais pas : les documents vérifiés dont je dispose ne répondent pas à cette question. Je peux vous mettre en relation avec une personne : dites-moi que vous souhaitez de l'aide et je vous proposerai un service vérifié, ou consultez l'annuaire des services dans l'application.",
} as const;

const DEFAULT_K = 5;
/** With a reranker, this many times more candidates are fetched for it to choose from. */
const RERANK_POOL = 4;

/**
 * Retrieval over published knowledge chunks (Atlas `$vectorSearch`) and answers grounded in
 * them. Hits under the threshold (the embedding model's, or RAG_MIN_SCORE) don't count:
 * with none left, the answer is NO_ANSWER and no model is asked. If a rerank model is configured
 * (`/admin/ai/routes/rerank`), it picks the best among the hits over the threshold.
 */
@Injectable()
export class RetrievalService {
  private readonly logger = new Logger(RetrievalService.name);
  private readonly minScore: number;

  constructor(
    private readonly chunks: KnowledgeChunksRepository,
    private readonly llm: LlmService,
    @Inject(LLM_SETTINGS) settings: Pick<LlmSettings, 'ragMinScore'>,
    @Optional() private readonly ai?: AiService,
  ) {
    this.minScore = settings.ragMinScore;
  }

  get threshold() {
    return this.minScore;
  }

  /** Published chunks relevant to `query` (score over the threshold), best first. */
  async search(query: string, options: RetrievalOptions & Pick<LlmCallOptions, 'knownNames'> = {}): Promise<ChunkHit[]> {
    const k = options.k ?? DEFAULT_K;
    const rerank = !!(await this.ai?.available('rerank'));
    const { hits, threshold } = await this.rawSearch(query, { ...options, k: rerank ? k * RERANK_POOL : k }, true, options.knownNames);
    const relevant = hits.filter((hit) => hit.score >= threshold);
    if (!rerank || relevant.length < 2) return relevant.slice(0, k);
    try {
      const ranked = await this.ai!.rerank(query, relevant.map((hit) => chunkEmbeddingText(hit)), k, options.knownNames);
      return ranked.map(({ index }) => relevant[index]);
    } catch (error) {
      this.logger.warn(`Reranking failed, keeping the vector search order: ${(error as Error).message}`);
      return relevant.slice(0, k);
    }
  }

  /** Admin preview: every hit with its score, and whether it passes the threshold. */
  async preview(input: KnowledgeSearchInput) {
    const { hits, threshold, space } = await this.rawSearch(
      input.query,
      {
        k: input.k,
        ...(input.institution && { institution: input.institution }),
        ...(input.language && { language: input.language }),
      },
      !input.includeUnpublished,
    );
    return {
      threshold,
      embeddingModel: space.model,
      hits: hits.map((hit) => ({ ...chunkHitView(hit), relevant: hit.score >= threshold })),
    };
  }

  /**
   * The question with what it takes from earlier messages written in ("and the deadline?" after a
   * question on fee waivers → "What is the deadline to apply for a fee waiver?"), so both the
   * vector search and the answer work from one self-contained question. Earlier messages never
   * reach the answer prompt: an old reply can't pass for a source.
   *
   * Without history there is no model call. If the call fails, times out or is over the turn's
   * budget, the question is used as the student wrote it.
   */
  async standaloneQuestion(question: string, history: ChatTurn[] = [], options: LlmCallOptions = {}): Promise<string> {
    if (!history.length) return question;
    try {
      const { question: rewritten } = await this.llm.structured(rewriteRequest(question, history), rewriteOutputSchema, options);
      return rewritten.trim() || question;
    } catch (error) {
      this.logger.warn(`Question rewrite failed, searching with the latest message: ${(error as Error).message}`);
      return question;
    }
  }

  /**
   * The model request for a grounded answer, or null when nothing relevant was found.
   * The agent streams it; `answer()` runs it in one go.
   */
  async prepareAnswer(
    latest: string,
    options: AnswerOptions = {},
  ): Promise<{ hits: ChunkHit[]; request: ChatRequest | null }> {
    const question = await this.standaloneQuestion(latest, options.history, options);
    const hits = await this.search(question, options);
    if (!hits.length) return { hits, request: null };
    const context = [
      'Sources:',
      ...hits.map((hit, i) => `[${i + 1}] ${sourceLabel(hit)}\n${hit.text}`),
    ].join('\n');
    return {
      hits,
      request: {
        task: 'answer',
        system: `${GUARDRAILS}

Answer the student's question using ONLY the numbered sources. After each statement, cite the source it comes from as [1], [2]... Do not cite a source that does not support the statement.
If the sources do not answer the question, reply exactly: I don't know.`,
        context,
        input: question,
      },
    };
  }

  /** Builds the answer from the model's text: citations from its `[n]` markers. */
  finishAnswer(text: string, hits: ChunkHit[], language: KnowledgeLanguage = 'en'): GroundedAnswer {
    const cited = [...new Set([...text.matchAll(/\[(\d+)\]/g)].map((match) => Number(match[1])))]
      .filter((n) => n >= 1 && n <= hits.length)
      .sort((a, b) => a - b);
    if (!cited.length || /^\s*(I don't know|je ne sais pas)\b/i.test(text)) {
      return { grounded: false, answer: NO_ANSWER[language], citations: [] };
    }
    return {
      grounded: true,
      answer: text.trim(),
      citations: cited.map((n) => citationOf(n, hits[n - 1])),
    };
  }

  /** A grounded answer with citations, or NO_ANSWER. */
  async answer(
    question: string,
    options: AnswerOptions = {},
  ): Promise<GroundedAnswer> {
    const language = options.language ?? 'en';
    const { hits, request } = await this.prepareAnswer(question, options);
    if (!request) return { grounded: false, answer: NO_ANSWER[language], citations: [] };
    const text = await this.llm.complete(request, options);
    return this.finishAnswer(text, hits, language);
  }

  private async rawSearch(
    query: string,
    options: RetrievalOptions,
    publishedOnly: boolean,
    knownNames?: readonly string[],
  ) {
    const { vector, space, minScore } = await this.llm.embedQuery(query, knownNames ? { knownNames } : {});
    const hits = await this.chunks.search({
      vector,
      space,
      k: options.k ?? DEFAULT_K,
      publishedOnly,
      ...(options.institution && { institution: options.institution }),
      ...(options.language && { language: options.language }),
    });
    return { hits, space, threshold: minScore ?? this.minScore };
  }
}

function rewriteRequest(question: string, history: ChatTurn[]): ChatRequest {
  return {
    task: 'rewrite',
    system: `${GUARDRAILS}

Rewrite the student's latest message as one question that can be understood without the conversation. It is used to search the university's documents.
- Replace words that refer to earlier messages ("it", "that", "the deadline") with what they refer to.
- If the latest message already stands on its own, or changes the subject, return it unchanged.
- Keep its language and meaning. Do not answer it, and add nothing the student did not say or ask about.`,
    input: question,
    history,
  };
}

function sourceLabel(hit: ChunkHit): string {
  const where = [hit.page !== undefined && `page ${hit.page}`, hit.heading && `section "${hit.heading}"`].filter(Boolean);
  return where.length ? `${hit.title} (${where.join(', ')})` : hit.title;
}

function citationOf(n: number, hit: ChunkHit): Citation {
  return {
    n,
    documentId: hit.documentId,
    title: hit.title,
    chunkIndex: hit.index,
    ...(hit.page !== undefined && { page: hit.page }),
    ...(hit.heading && { heading: hit.heading }),
    score: Math.round(hit.score * 10_000) / 10_000,
  };
}
