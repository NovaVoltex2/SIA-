import { readFile } from 'node:fs/promises';
import { z } from 'zod';
import type { LlmService } from '../../llm/llm.service.js';
import { chunkBlocks } from '../chunking.js';
import type { ChunkHit, KnowledgeChunksRepository, VectorQuery } from '../knowledge-chunks.repository.js';
import { KNOWLEDGE_LANGUAGES } from '../knowledge.types.js';
import { RetrievalService } from '../retrieval.service.js';
import { extractText, type TextBlock } from '../text-extraction.js';

/**
 * RAG evaluation (plan Phase 3 step 3, proposal §10.3): runs question/answer pairs through the
 * real chunking, embedding model, threshold, answer prompt and citation parsing, and reports
 * hit rate, citation accuracy, abstention on unanswerable questions and answer coverage.
 * Vector search is computed in memory with Atlas's scoring ((1 + cosine) / 2), so it runs
 * anywhere; production retrieval does the same ranking in Atlas.
 *
 * Set format (`test/fixtures/eval/*.json`): documents given inline (`pages` = PDF-like pages of
 * lines, `lines` = Markdown-like lines with `# ` headings) or as a `file` path (PDF, DOCX, TXT,
 * MD, relative to the set file), and pairs with `expectedDocument` (a document key, or null when
 * the documents don't answer and the assistant should say it doesn't know). A pair with `history`
 * is a follow-up: its question is completed from the earlier messages first, as in a conversation.
 */

const documentSchema = z
  .object({
    key: z.string().min(1),
    title: z.string().min(1),
    language: z.enum(KNOWLEDGE_LANGUAGES).default('en'),
    pages: z.array(z.array(z.string())).optional(),
    lines: z.array(z.string()).optional(),
    file: z.string().optional(),
  })
  .refine((doc) => [doc.pages, doc.lines, doc.file].filter(Boolean).length === 1, {
    message: 'give exactly one of pages, lines or file',
  });

export const evalSetSchema = z.object({
  name: z.string(),
  description: z.string().optional(),
  institution: z.string().default('eval'),
  k: z.number().int().min(1).max(20).default(5),
  documents: z.array(documentSchema).min(1),
  pairs: z
    .array(
      z.object({
        question: z.string().min(1),
        /** Earlier messages, oldest first: the pair then tests a follow-up question. */
        history: z.array(z.object({ role: z.enum(['student', 'assistant']), content: z.string().min(1) })).default([]),
        expectedDocument: z.string().nullable(),
        expectedAnswerContains: z.array(z.string()).default([]),
        language: z.enum(KNOWLEDGE_LANGUAGES).optional(),
      }),
    )
    .min(1),
});
export type EvalSet = z.infer<typeof evalSetSchema>;

export interface PairResult {
  question: string;
  /** What was searched: the question, completed from `history` when the pair has one. */
  searched: string;
  expectedDocument: string | null;
  /** Documents (keys) found above the threshold, best first. */
  retrieved: string[];
  /** Best score found, relevant or not (to tune RAG_MIN_SCORE). */
  topScore: number;
  grounded: boolean;
  cited: string[];
  hit: boolean;
  citationCorrect: boolean;
  abstainedCorrectly: boolean;
  answerContainsExpected: boolean;
  answer: string;
}

export interface EvalReport {
  name: string;
  provider: string;
  chatModel: string;
  embeddingModel: string;
  threshold: number;
  pairs: number;
  answerable: number;
  unanswerable: number;
  /** Answerable pairs whose expected document is among the relevant hits. */
  hitRate: number;
  /** Answerable pairs answered (grounded) with the expected document cited first. */
  citationAccuracy: number;
  /** Cited documents that were the expected one, over all citations (answerable pairs). */
  citationPrecision: number;
  /** Unanswerable pairs where the assistant said it didn't know. */
  abstentionRate: number;
  /** Answerable pairs whose answer contains every expected phrase. */
  answerCoverage: number;
  results: PairResult[];
}

interface MemoryChunk extends ChunkHit {
  key: string;
  embedding: number[];
}

/** The chunks repository, in memory, ranking like Atlas Vector Search. */
class MemoryChunks {
  constructor(private readonly chunks: MemoryChunk[]) {}

  async search(query: VectorQuery): Promise<ChunkHit[]> {
    return this.chunks
      .filter((chunk) => !query.language || chunk.language === query.language)
      .map((chunk) => ({ ...chunk, score: (1 + cosine(query.vector, chunk.embedding)) / 2 }))
      .sort((a, b) => b.score - a.score)
      .slice(0, query.k);
  }
}

export async function loadEvalSet(path: string): Promise<EvalSet> {
  return evalSetSchema.parse(JSON.parse(await readFile(path, 'utf8')));
}

export async function runRagEval(
  set: EvalSet,
  llm: LlmService,
  options: { threshold: number; baseDir?: string },
): Promise<EvalReport> {
  const chunks: MemoryChunk[] = [];
  for (const doc of set.documents) {
    const blocks = await documentBlocks(doc, options.baseDir ?? '.');
    const pieces = chunkBlocks(blocks);
    const { vectors } = await llm.embedDocuments(
      pieces.map((piece) => [doc.title, piece.heading, piece.text].filter(Boolean).join('\n')),
    );
    pieces.forEach((piece, i) =>
      chunks.push({
        key: doc.key,
        id: `${doc.key}:${piece.index}`,
        documentId: doc.key,
        documentVersion: 1,
        index: piece.index,
        text: piece.text,
        title: doc.title,
        institution: set.institution,
        language: doc.language,
        published: true,
        score: 0,
        embedding: vectors[i],
        ...(piece.page !== undefined && { page: piece.page }),
        ...(piece.heading && { heading: piece.heading }),
      }),
    );
  }

  const retrieval = new RetrievalService(new MemoryChunks(chunks) as unknown as KnowledgeChunksRepository, llm, {
    ragMinScore: options.threshold,
  });

  const results: PairResult[] = [];
  for (const pair of set.pairs) {
    const language = pair.language ?? 'en';
    const searched = await retrieval.standaloneQuestion(pair.question, pair.history);
    const raw = await retrieval.preview({ query: searched, k: set.k, language, includeUnpublished: false });
    const hits = raw.hits.filter((hit) => hit.relevant).map((hit) => ({ documentId: hit.documentId, score: hit.score }));
    const answer = await retrieval.answer(searched, { k: set.k, language });
    const retrieved = [...new Set(hits.map((hit) => hit.documentId))];
    const cited = answer.citations.map((citation) => citation.documentId);
    const expected = pair.expectedDocument;
    results.push({
      question: pair.question,
      searched,
      expectedDocument: expected,
      retrieved,
      topScore: raw.hits[0]?.score ?? 0,
      grounded: answer.grounded,
      cited,
      hit: expected !== null && retrieved.includes(expected),
      citationCorrect: expected !== null && answer.grounded && cited[0] === expected,
      abstainedCorrectly: expected === null && !answer.grounded,
      answerContainsExpected:
        expected !== null &&
        answer.grounded &&
        pair.expectedAnswerContains.every((phrase) => answer.answer.toLowerCase().includes(phrase.toLowerCase())),
      answer: answer.answer,
    });
  }

  const answerable = results.filter((result) => result.expectedDocument !== null);
  const unanswerable = results.filter((result) => result.expectedDocument === null);
  const citations = answerable.flatMap((result) => result.cited.map((doc) => doc === result.expectedDocument));
  return {
    name: set.name,
    provider: llm.chatModel.provider,
    chatModel: llm.chatModel.model,
    embeddingModel: llm.embeddingModel.model,
    threshold: options.threshold,
    pairs: results.length,
    answerable: answerable.length,
    unanswerable: unanswerable.length,
    hitRate: ratio(answerable.filter((result) => result.hit).length, answerable.length),
    citationAccuracy: ratio(answerable.filter((result) => result.citationCorrect).length, answerable.length),
    citationPrecision: ratio(citations.filter(Boolean).length, citations.length),
    abstentionRate: ratio(unanswerable.filter((result) => result.abstainedCorrectly).length, unanswerable.length),
    answerCoverage: ratio(answerable.filter((result) => result.answerContainsExpected).length, answerable.length),
    results,
  };
}

/** A plain-text report for the terminal. */
export function formatReport(report: EvalReport): string {
  const pct = (value: number) => `${(value * 100).toFixed(1)}%`;
  const lines = [
    `RAG evaluation: ${report.name} (${report.provider}: ${report.chatModel} / ${report.embeddingModel}, threshold ${report.threshold})`,
    `  pairs ${report.pairs} (answerable ${report.answerable}, unanswerable ${report.unanswerable})`,
    `  hit rate           ${pct(report.hitRate)}`,
    `  citation accuracy  ${pct(report.citationAccuracy)}`,
    `  citation precision ${pct(report.citationPrecision)}`,
    `  abstention         ${pct(report.abstentionRate)}`,
    `  answer coverage    ${pct(report.answerCoverage)}`,
    '',
  ];
  for (const result of report.results) {
    const ok = result.expectedDocument === null ? result.abstainedCorrectly : result.citationCorrect && result.answerContainsExpected;
    lines.push(
      `  ${ok ? 'ok  ' : 'MISS'} ${result.question}${result.searched === result.question ? '' : ` → ${result.searched}`}  [expected ${result.expectedDocument ?? 'none'}; retrieved ${result.retrieved.join(',') || '-'}; top ${result.topScore.toFixed(3)}; cited ${result.cited.join(',') || '-'}]`,
    );
  }
  return lines.join('\n');
}

async function documentBlocks(doc: EvalSet['documents'][number], baseDir: string): Promise<TextBlock[]> {
  if (doc.pages) return doc.pages.map((lines, i) => ({ text: lines.join('\n'), page: i + 1 }));
  if (doc.lines) {
    return doc.lines.map((line) => (line.startsWith('# ') ? { text: line.slice(2), isHeading: true } : { text: line }));
  }
  const path = new URL(doc.file!, `file://${baseDir.replace(/\/?$/, '/')}`).pathname;
  const data = await readFile(path);
  const type = path.endsWith('.pdf')
    ? 'application/pdf'
    : path.endsWith('.docx')
      ? 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
      : path.endsWith('.md')
        ? 'text/markdown'
        : 'text/plain';
  return extractText(data, type);
}

function cosine(a: number[], b: number[]): number {
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  return na && nb ? dot / Math.sqrt(na * nb) : 0;
}

const ratio = (part: number, whole: number) => (whole ? part / whole : 1);
