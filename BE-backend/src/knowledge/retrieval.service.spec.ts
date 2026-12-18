import { ConfigService } from '@nestjs/config';
import type { LlmService } from '../llm/llm.service.js';
import type { ChunkHit, KnowledgeChunksRepository } from './knowledge-chunks.repository.js';
import { NO_ANSWER, RetrievalService } from './retrieval.service.js';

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

function service(hits: ChunkHit[], reply = 'Answer [1]') {
  const search = vi.fn().mockResolvedValue(hits);
  const complete = vi.fn().mockResolvedValue(reply);
  const chunks = { search } as unknown as KnowledgeChunksRepository;
  const llm = { embedQuery: vi.fn().mockResolvedValue([1, 0]), complete, embeddingModel: { model: 'm' } } as unknown as LlmService;
  const config = new ConfigService({ RAG_MIN_SCORE: 0.7 });
  return { retrieval: new RetrievalService(chunks, llm, config as never), search, complete };
}

describe('RetrievalService', () => {
  it('drops hits under the threshold and filters to published chunks of the institution', async () => {
    const { retrieval, search } = service([hit({ score: 0.9 }), hit({ id: 'x', score: 0.69 })]);
    const hits = await retrieval.search('q', { institution: 'ub', k: 3 });
    expect(hits).toHaveLength(1);
    expect(search).toHaveBeenCalledWith(expect.objectContaining({ publishedOnly: true, institution: 'ub', k: 3 }));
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

  it('treats an uncited or "I don\'t know" reply as not grounded', async () => {
    expect((await service([hit({})], 'Something without sources').retrieval.answer('q')).grounded).toBe(false);
    expect((await service([hit({})], "I don't know.").retrieval.answer('q')).grounded).toBe(false);
  });
});
