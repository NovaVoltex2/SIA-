import type { AiService } from '../ai/ai.service.js';
import { embeddingSpace } from '../ai/ai.types.js';
import type { LlmService } from '../llm/llm.service.js';
import type { ChunkHit, KnowledgeChunksRepository } from './knowledge-chunks.repository.js';
import { NO_ANSWER, RetrievalService } from './retrieval.service.js';

const SPACE = embeddingSpace({ provider: 'p', modelName: 'm', dimensions: 2, version: '1' });

const hit = (over: Partial<ChunkHit>): ChunkHit => ({
  id: 'c',
  documentId: 'd1',
  documentVersion: 1,
  index: 0,
  text: 'text',
  title: 'Fees guide',
  institution: 'ub',
  language: 'en',
  published: true,
  score: 0.9,
  ...over,
});

function service(hits: ChunkHit[], reply = 'Answer [1]', structured = vi.fn(), ai?: Partial<AiService>, minScore?: number) {
  const search = vi.fn().mockResolvedValue(hits);
  const complete = vi.fn().mockResolvedValue(reply);
  const chunks = { search } as unknown as KnowledgeChunksRepository;
  const embedQuery = vi.fn().mockResolvedValue({ vector: [1, 0], space: SPACE, ...(minScore !== undefined && { minScore }) });
  const llm = { embedQuery, structured, complete } as unknown as LlmService;
  return { retrieval: new RetrievalService(chunks, llm, { ragMinScore: 0.7 }, ai as AiService), search, complete, structured, embedQuery };
}

describe('RetrievalService', () => {
  it('drops hits under the threshold and filters to published chunks of the institution', async () => {
    const { retrieval, search } = service([hit({ score: 0.9 }), hit({ id: 'x', score: 0.69 })]);
    const hits = await retrieval.search('q', { institution: 'ub', k: 3 });
    expect(hits).toHaveLength(1);
    expect(search).toHaveBeenCalledWith(expect.objectContaining({ publishedOnly: true, institution: 'ub', k: 3, space: SPACE }));
  });

  it("uses the embedding model's own threshold before the deployment's", async () => {
    const { retrieval } = service([hit({ score: 0.5 })], undefined, undefined, undefined, 0.4);
    expect(await retrieval.search('q')).toHaveLength(1);
  });

  it('lets a reranker choose among the relevant hits, and keeps the search order when it fails', async () => {
    const hits = [hit({ id: 'a' }), hit({ id: 'b' }), hit({ id: 'low', score: 0.1 })];
    const rerank = vi.fn().mockResolvedValue([{ index: 1, score: 0.99 }]);
    const { retrieval, search } = service(hits, undefined, undefined, { available: async () => true, rerank });
    expect((await retrieval.search('q', { k: 1 })).map(({ id }) => id)).toEqual(['b']);
    expect(search).toHaveBeenCalledWith(expect.objectContaining({ k: 4 }));
    expect(rerank.mock.calls[0][1]).toHaveLength(2);
    rerank.mockRejectedValue(new Error('down'));
    expect((await retrieval.search('q', { k: 1 })).map(({ id }) => id)).toEqual(['a']);
  });

  it('says it does not know, without calling the model, when nothing is relevant', async () => {
    const { retrieval, complete } = service([hit({ score: 0.5 })]);
    expect(await retrieval.answer('q', { language: 'fr' })).toEqual({ grounded: false, answer: NO_ANSWER.fr, citations: [] });
    expect(complete).not.toHaveBeenCalled();
  });

  it('builds citations from the [n] markers the model used, ignoring unknown ones', async () => {
    const { retrieval } = service([hit({ page: 2 }), hit({ documentId: 'd2', title: 'Leaflet', heading: 'Booking' })], 'A [2]. B [1][7].');
    const answer = await retrieval.answer('q');
    expect(answer.grounded).toBe(true);
    expect(answer.citations).toEqual([
      expect.objectContaining({ n: 1, documentId: 'd1', page: 2 }),
      expect.objectContaining({ n: 2, documentId: 'd2', heading: 'Booking' }),
    ]);
  });

  describe('with conversation history', () => {
    const history = [
      { role: 'student' as const, content: 'Can I get a fee waiver?' },
      { role: 'assistant' as const, content: 'Yes, by 1 January [1].' },
    ];

    it('searches and answers with the completed question, keeping earlier messages out of the answer prompt', async () => {
      const structured = vi.fn().mockResolvedValue({ question: 'What is the deadline for a fee waiver?' });
      const { retrieval, embedQuery } = service([hit({})], undefined, structured);
      const budget = {} as never;
      const { request } = await retrieval.prepareAnswer('And the deadline?', { history, budget });
      expect(structured).toHaveBeenCalledWith(
        expect.objectContaining({ task: 'rewrite', input: 'And the deadline?', history }),
        expect.anything(),
        expect.objectContaining({ budget }),
      );
      expect(embedQuery).toHaveBeenCalledWith('What is the deadline for a fee waiver?', expect.anything());
      expect(request!.input).toBe('What is the deadline for a fee waiver?');
      expect(JSON.stringify(request)).not.toContain('1 January');
    });

    it('makes no extra model call without history', async () => {
      const { retrieval, structured } = service([hit({})]);
      expect((await retrieval.prepareAnswer('q', { history: [] })).request!.input).toBe('q');
      expect(structured).not.toHaveBeenCalled();
    });

    it("falls back to the student's own words when the rewrite fails or is empty", async () => {
      for (const structured of [vi.fn().mockRejectedValue(new Error('timeout')), vi.fn().mockResolvedValue({ question: ' ' })]) {
        const { retrieval } = service([hit({})], undefined, structured);
        expect((await retrieval.prepareAnswer('And the deadline?', { history })).request!.input).toBe('And the deadline?');
      }
    });
  });

  it('treats an uncited or "I don\'t know" reply as not grounded', async () => {
    expect((await service([hit({})], 'Something without sources').retrieval.answer('q')).grounded).toBe(false);
    expect((await service([hit({})], "I don't know.").retrieval.answer('q')).grounded).toBe(false);
  });
});
