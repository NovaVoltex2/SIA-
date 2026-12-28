import {
  DeleteObjectCommand,
  GetObjectCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import {
  DeleteMessageCommand,
  GetQueueAttributesCommand,
  ReceiveMessageCommand,
  SendMessageCommand,
  SQSClient,
} from '@aws-sdk/client-sqs';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { ConfigService } from '@nestjs/config';
import { randomUUID } from 'node:crypto';
import { clientOptions, s3Config, sqsConfig } from '../src/aws/aws.config.js';
import { envSchema, type Env } from '../src/config/env.schema.js';

/**
 * The local AWS emulators behave like AWS for what the backend relies on, using the app's own
 * config (src/aws/aws.config.ts). Needs `docker compose up -d` and `pnpm run infra:init`
 * (CI does both).
 */
describe('Local AWS emulation (e2e)', () => {
  const config = new ConfigService<Env, true>(envSchema.parse(process.env));
  const s3Settings = s3Config(config);
  const s3 = new S3Client({
    ...clientOptions(s3Settings),
    forcePathStyle: s3Settings.forcePathStyle,
    // Otherwise the SDK signs a CRC32 of the (empty) body into presigned PUT URLs, and S3
    // (RustFS 1.1+, like AWS) rejects the real upload with BadDigest.
    requestChecksumCalculation: 'WHEN_REQUIRED',
  });
  const sqsSettings = sqsConfig(config);
  const sqs = new SQSClient(clientOptions(sqsSettings));

  describe('S3', () => {
    const key = `e2e/${randomUUID()}.txt`;

    afterAll(async () => {
      await s3.send(new DeleteObjectCommand({ Bucket: s3Settings.bucket, Key: key }));
    });

    it('uploads and downloads through presigned URLs, as browsers will', async () => {
      const putUrl = await getSignedUrl(
        s3,
        new PutObjectCommand({ Bucket: s3Settings.bucket, Key: key, ContentType: 'text/plain' }),
        { expiresIn: 60 },
      );
      const put = await fetch(putUrl, {
        method: 'PUT',
        body: 'hello from a presigned PUT',
        headers: { 'content-type': 'text/plain' },
      });
      expect(put.status).toBe(200);

      const getUrl = await getSignedUrl(s3, new GetObjectCommand({ Bucket: s3Settings.bucket, Key: key }), {
        expiresIn: 60,
      });
      const get = await fetch(getUrl);
      expect(get.status).toBe(200);
      expect(await get.text()).toBe('hello from a presigned PUT');
    });

    it('refuses anonymous and tampered requests, like a private bucket', async () => {
      const base = `${s3Settings.endpoint}/${s3Settings.bucket}/${key}`;
      expect((await fetch(base)).status).toBe(403);
      const getUrl = await getSignedUrl(s3, new GetObjectCommand({ Bucket: s3Settings.bucket, Key: key }), {
        expiresIn: 60,
      });
      const tampered = getUrl.replace(/X-Amz-Signature=[0-9a-f]{4}/, 'X-Amz-Signature=0000');
      expect((await fetch(tampered)).status).toBeGreaterThanOrEqual(400);
    });
  });

  describe('SQS', () => {
    it('sends and receives on the configured queues', async () => {
      const body = JSON.stringify({ probe: randomUUID() });
      await sqs.send(new SendMessageCommand({ QueueUrl: sqsSettings.queues.jobs, MessageBody: body }));
      let received: string | undefined;
      for (let attempt = 0; attempt < 5 && !received; attempt++) {
        const res = await sqs.send(
          new ReceiveMessageCommand({ QueueUrl: sqsSettings.queues.jobs, MaxNumberOfMessages: 10, WaitTimeSeconds: 1 }),
        );
        const match = res.Messages?.find((message) => message.Body === body);
        if (match) {
          received = match.Body;
          await sqs.send(new DeleteMessageCommand({ QueueUrl: sqsSettings.queues.jobs, ReceiptHandle: match.ReceiptHandle }));
        }
      }
      expect(received).toBe(body);
    });

    it('has a dead-letter queue configured on each queue', async () => {
      for (const url of Object.values(sqsSettings.queues)) {
        const { Attributes } = await sqs.send(
          new GetQueueAttributesCommand({ QueueUrl: url, AttributeNames: ['RedrivePolicy'] }),
        );
        expect(JSON.parse(Attributes!.RedrivePolicy!)).toMatchObject({
          deadLetterTargetArn: expect.stringContaining('-dlq'),
        });
      }
    });
  });
});
