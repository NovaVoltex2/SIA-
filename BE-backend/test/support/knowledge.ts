import { CreateQueueCommand, DeleteQueueCommand, SQSClient } from '@aws-sdk/client-sqs';
import { ConfigService } from '@nestjs/config';
import { clientOptions, sqsConfig } from '../../src/aws/aws.config.js';
import { envSchema, type Env } from '../../src/config/env.schema.js';
import { QUEUE_OPTIONS, type QueueOptions } from '../../src/queue/queue.types.js';
import type { TestApp, SignedInUser } from './test-app.js';
import type { TestingModuleBuilder } from '@nestjs/testing';

/** Polls `check` until it returns a truthy value (Atlas Search indexes and documents lag a little). */
export async function eventually<T>(check: () => Promise<T>, timeoutMs = 30_000, everyMs = 300): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  let last: T;
  do {
    last = await check();
    if (last) return last;
    await new Promise((resolve) => setTimeout(resolve, everyMs));
  } while (Date.now() < deadline);
  return last;
}

/** Own SQS queues for a suite whose app consumes (the shared test queues hold other suites' messages). */
export async function ownQueues(name: string) {
  const config = new ConfigService<Env, true>(envSchema.parse(process.env));
  const settings = sqsConfig(config);
  const sqs = new SQSClient(clientOptions(settings));
  const suffix = `${name}-${Date.now()}-${process.pid}`;
  const urls: string[] = [];
  for (const queue of [`sia-notifications-${suffix}`, `sia-jobs-${suffix}`]) {
    const { QueueUrl } = await sqs.send(new CreateQueueCommand({ QueueName: queue, Attributes: { VisibilityTimeout: '10' } }));
    urls.push(QueueUrl!);
  }
  return {
    override: (builder: TestingModuleBuilder) =>
      builder.overrideProvider(QUEUE_OPTIONS).useValue({
        region: settings.region,
        ...(settings.endpoint && { endpoint: settings.endpoint }),
        queues: { notifications: urls[0], jobs: urls[1] },
        consumersEnabled: true,
        concurrency: 5,
        waitTimeSeconds: 1,
        visibilityTimeoutSeconds: 10,
      } satisfies QueueOptions),
    async remove() {
      for (const url of urls) await sqs.send(new DeleteQueueCommand({ QueueUrl: url })).catch(() => undefined);
      sqs.destroy();
    },
  };
}

/** As a browser would: PUT the bytes to the presigned URL with the returned headers. */
export async function putUpload(upload: { url: string; headers: Record<string, string> }, body: Buffer) {
  const headers = Object.fromEntries(
    Object.entries(upload.headers).filter(([name]) => name.toLowerCase() !== 'content-length'),
  );
  const res = await fetch(upload.url, { method: 'PUT', headers, body: new Uint8Array(body) });
  if (!res.ok) throw new Error(`Upload failed: ${res.status} ${await res.text()}`);
}

export interface UploadedDocument {
  id: string;
}

/** Admin upload through the real routes: upload-url, PUT, confirm. */
export async function uploadKnowledge(
  t: TestApp,
  admin: SignedInUser,
  meta: { title: string; institution: string; language?: 'en' | 'fr'; source?: string },
  file: { filename: string; contentType: string; body: Buffer },
): Promise<UploadedDocument> {
  const res = await t.http
    .post('/api/v1/admin/knowledge/upload-url')
    .set(admin.auth)
    .send({
      title: meta.title,
      source: meta.source ?? 'SIA e2e synthetic document',
      institution: meta.institution,
      language: meta.language ?? 'en',
      filename: file.filename,
      contentType: file.contentType,
      size: file.body.length,
    })
    .expect(201);
  await putUpload(res.body.upload, file.body);
  await t.http.post(`/api/v1/admin/knowledge/${res.body.document.id}/confirm`).set(admin.auth).expect(200);
  return { id: res.body.document.id };
}
