import { randomUUID } from 'node:crypto';
import { getConnectionToken } from '@nestjs/mongoose';
import { Types, type Connection } from 'mongoose';
import { IngestionScheduler } from '../src/knowledge/ingestion.scheduler.js';
import { KnowledgeDocumentsRepository } from '../src/knowledge/knowledge-documents.repository.js';
import { StalledIngestion } from '../src/knowledge/stalled-ingestion.js';
import { createTestApp, type TestApp } from './support/test-app.js';

/** Recovery of stalled knowledge documents against MongoDB, with scheduling recorded. */
describe('Stalled knowledge ingestion (e2e)', () => {
  let t: TestApp;
  let db: Connection;
  let documents: KnowledgeDocumentsRepository;
  const scheduled: string[] = [];

  beforeAll(async () => {
    t = await createTestApp({
      override: (builder) =>
        builder.overrideProvider(IngestionScheduler).useValue({ schedule: async (id: string) => void scheduled.push(id) }),
    });
    db = t.app.get<Connection>(getConnectionToken());
    documents = t.app.get(KnowledgeDocumentsRepository);
  });
  afterAll(() => t.app.close());

  async function document(status: 'pending' | 'uploaded' | 'processing', minutesAgo: number) {
    const { id } = await documents.create({
      title: 'Stalled', source: 'test', institution: 'stalled-test', language: 'en', tags: [], filename: 'a.txt',
      contentType: 'text/plain', size: 1, objectKey: `knowledge/${randomUUID()}`, uploadedBy: 'test',
    });
    if (status !== 'pending') await documents.transition(id, ['pending'], 'uploaded');
    if (status === 'processing') await documents.claimForIngestion(id, 'run');
    await age(id, minutesAgo);
    return id;
  }
  const age = (id: string, minutes: number) => {
    const at = new Date(Date.now() - minutes * 60_000);
    return db.collection('knowledge_documents').updateOne({ _id: new Types.ObjectId(id) }, [
      { $set: { updatedAt: at, processingStartedAt: { $cond: ['$processingStartedAt', at, '$$REMOVE'] } } },
    ]);
  };
  const mine = (ids: string[]) => scheduled.splice(0).filter((id) => ids.includes(id));

  it('reschedules abandoned documents only, waits between tries, and gives up after three', async () => {
    const lost = await document('uploaded', 15);
    const crashed = await document('processing', 15);
    const busy = await document('processing', 2);
    const unconfirmed = await document('pending', 60);
    const all = [lost, crashed, busy, unconfirmed];
    const sweeper = t.app.get(StalledIngestion);

    await sweeper.run();
    expect(mine(all).sort()).toEqual([lost, crashed].sort());
    await sweeper.run();
    expect(mine(all)).toEqual([]);
    // The rescheduled run can take the document over from the one that crashed.
    expect(await documents.claimForIngestion(crashed, 'retry')).not.toBeNull();

    for (let i = 0; i < 2; i++) {
      await age(crashed, 15);
      await sweeper.run();
      expect(mine([crashed])).toEqual([crashed]);
    }
    await age(crashed, 15);
    await sweeper.run();
    expect(mine([crashed])).toEqual([]);
    expect(await documents.findById(crashed)).toMatchObject({ status: 'failed', error: expect.stringContaining('several times') });
    // An admin's re-ingest starts with a clean count.
    await documents.transition(crashed, ['failed'], 'uploaded');
    await age(crashed, 15);
    await sweeper.run();
    expect(mine([crashed])).toEqual([crashed]);
  });
});
