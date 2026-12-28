import { S3Client } from '@aws-sdk/client-s3';
import type { ConfigService } from '@nestjs/config';
import { S3Disk } from '@nestjs/storage';
import { clientOptions, s3Config } from '../aws/aws.config.js';
import type { Env } from '../config/env.schema.js';

/** The disk name of the private documents bucket (`S3_BUCKET_DOCUMENTS`). */
export const DOCUMENTS_DISK = 'documents';

/**
 * The documents bucket as a `@nestjs/storage` disk, from `s3Config`. Credentials come from the
 * AWS SDK's default chain (env vars locally, the App Runner instance role in AWS), which S3Disk
 * alone doesn't read: it only knows the env vars. The SDK caches and refreshes them.
 */
export function createDocumentsDisk(config: ConfigService<Env, true>): S3Disk {
  const settings = s3Config(config);
  const sdk = new S3Client(clientOptions(settings));
  return new S3Disk({
    bucket: settings.bucket,
    region: settings.region,
    ...(settings.endpoint && { endpoint: settings.endpoint }),
    forcePathStyle: settings.forcePathStyle,
    credentials: async () => {
      const { accessKeyId, secretAccessKey, sessionToken } = await sdk.config.credentials();
      return sessionToken ? { accessKeyId, secretAccessKey, sessionToken } : { accessKeyId, secretAccessKey };
    },
    timeout: '30s',
  });
}
