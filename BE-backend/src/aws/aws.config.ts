import type { ConfigService } from '@nestjs/config';
import type { Env } from '../config/env.schema.js';

/**
 * Client settings for every AWS service the backend uses, from validated config.
 * Locally the endpoints point at the emulators (docker-compose.yml); in production they are
 * unset and the SDK uses AWS's regional endpoints. Business code never sees an endpoint.
 */
export interface AwsServiceConfig {
  region: string;
  endpoint?: string;
}

export function s3Config(config: ConfigService<Env, true>) {
  return {
    region: config.get('AWS_REGION', { infer: true }),
    endpoint: config.get('AWS_ENDPOINT_URL_S3', { infer: true }),
    forcePathStyle: config.get('S3_FORCE_PATH_STYLE', { infer: true }),
    bucket: config.get('S3_BUCKET_DOCUMENTS', { infer: true }),
  };
}

export function sqsConfig(config: ConfigService<Env, true>): AwsServiceConfig & {
  queues: { notifications: string; jobs: string };
} {
  return {
    region: config.get('AWS_REGION', { infer: true }),
    endpoint: config.get('AWS_ENDPOINT_URL_SQS', { infer: true }),
    queues: {
      notifications: config.get('SQS_QUEUE_URL_NOTIFICATIONS', { infer: true }),
      jobs: config.get('SQS_QUEUE_URL_JOBS', { infer: true }),
    },
  };
}

/** `{ region, endpoint? }` without undefined keys, as the AWS SDK clients expect. */
export function clientOptions({ region, endpoint }: AwsServiceConfig) {
  return endpoint ? { region, endpoint } : { region };
}
