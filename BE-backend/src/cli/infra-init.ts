/**
 * Creates the AWS resources the backend needs on the local emulators (RustFS for S3, ElasticMQ
 * for SQS): the documents bucket with browser CORS, and each queue with its dead-letter queue.
 * Idempotent. In real AWS these come from Terraform (infra/), so this refuses to run without
 * local endpoints.
 *
 *   docker compose up -d && pnpm run infra:init
 *
 * Reads AWS_* / S3_* / SQS_* from the environment (.env or CI), like the app.
 */
import {
  CreateBucketCommand,
  HeadBucketCommand,
  PutBucketCorsCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import {
  CreateQueueCommand,
  GetQueueAttributesCommand,
  SQSClient,
} from '@aws-sdk/client-sqs';
import { envSchema } from '../config/env.schema.js';

/** Messages that fail this many times move to the queue's DLQ. */
const MAX_RECEIVES = 5;

async function main() {
  const env = envSchema
    .pick({
      AWS_REGION: true,
      AWS_ENDPOINT_URL_S3: true,
      AWS_ENDPOINT_URL_SQS: true,
      S3_FORCE_PATH_STYLE: true,
      S3_BUCKET_DOCUMENTS: true,
      SQS_QUEUE_URL_NOTIFICATIONS: true,
      SQS_QUEUE_URL_JOBS: true,
      CORS_ORIGINS: true,
    })
    .parse(process.env);
  if (!env.AWS_ENDPOINT_URL_S3 || !env.AWS_ENDPOINT_URL_SQS) {
    throw new Error(
      'infra:init only provisions local emulators: set AWS_ENDPOINT_URL_S3 and AWS_ENDPOINT_URL_SQS. Real AWS resources come from Terraform (infra/).',
    );
  }

  const s3 = new S3Client({
    region: env.AWS_REGION,
    endpoint: env.AWS_ENDPOINT_URL_S3,
    forcePathStyle: env.S3_FORCE_PATH_STYLE,
  });
  const bucket = env.S3_BUCKET_DOCUMENTS;
  try {
    await s3.send(new HeadBucketCommand({ Bucket: bucket }));
    console.log(`bucket ${bucket}: exists`);
  } catch {
    await s3.send(new CreateBucketCommand({ Bucket: bucket }));
    console.log(`bucket ${bucket}: created`);
  }
  // Browsers upload and download with presigned URLs, straight to S3.
  await s3.send(
    new PutBucketCorsCommand({
      Bucket: bucket,
      CORSConfiguration: {
        CORSRules: [
          {
            AllowedOrigins: env.CORS_ORIGINS.length ? env.CORS_ORIGINS : ['http://localhost:5173'],
            AllowedMethods: ['GET', 'PUT', 'HEAD'],
            AllowedHeaders: ['*'],
            ExposeHeaders: ['ETag'],
            MaxAgeSeconds: 3000,
          },
        ],
      },
    }),
  ).catch((error: unknown) => {
    // Some emulators don't implement bucket CORS; uploads from tests and the API still work.
    console.warn(`bucket CORS not set (${error instanceof Error ? error.message : String(error)})`);
  });

  const sqs = new SQSClient({ region: env.AWS_REGION, endpoint: env.AWS_ENDPOINT_URL_SQS });
  for (const url of [env.SQS_QUEUE_URL_NOTIFICATIONS, env.SQS_QUEUE_URL_JOBS]) {
    const name = url.split('/').pop()!;
    const dlq = await sqs.send(new CreateQueueCommand({ QueueName: `${name}-dlq` }));
    const { Attributes } = await sqs.send(
      new GetQueueAttributesCommand({ QueueUrl: dlq.QueueUrl!, AttributeNames: ['QueueArn'] }),
    );
    await sqs.send(
      new CreateQueueCommand({
        QueueName: name,
        Attributes: {
          VisibilityTimeout: '60',
          RedrivePolicy: JSON.stringify({
            deadLetterTargetArn: Attributes!.QueueArn,
            maxReceiveCount: String(MAX_RECEIVES),
          }),
        },
      }),
    );
    console.log(`queue ${name} (+ ${name}-dlq): ready`);
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
