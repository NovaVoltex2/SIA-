import { SQSClient } from '@aws-sdk/client-sqs';
import { type DynamicModule, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { clientOptions, sqsConfig } from '../aws/aws.config.js';
import type { Env } from '../config/env.schema.js';
import { ProcessedMessagesStore } from './processed-messages.store.js';
import { QueueService, SQS_CLIENT } from './queue.service.js';
import { QUEUE_OPTIONS, type QueueOptions } from './queue.types.js';

export interface QueueModuleOptions {
  /** Overrides `QUEUE_CONSUMERS_ENABLED`: the worker passes `true`. */
  consume?: boolean;
}

/**
 * `QueueService` for the whole app (global). Import `QueueModule.forRoot()` once, in the root
 * module: AppModule (sends only, unless `QUEUE_CONSUMERS_ENABLED`) and WorkerModule (consumes).
 */
@Module({})
export class QueueModule {
  static forRoot(options: QueueModuleOptions = {}): DynamicModule {
    return {
      module: QueueModule,
      global: true,
      providers: [
        {
          provide: QUEUE_OPTIONS,
          inject: [ConfigService],
          useFactory: (config: ConfigService<Env, true>): QueueOptions => {
            const sqs = sqsConfig(config);
            return {
              region: sqs.region,
              ...(sqs.endpoint && { endpoint: sqs.endpoint }),
              queues: sqs.queues,
              consumersEnabled:
                options.consume ?? config.get('QUEUE_CONSUMERS_ENABLED', { infer: true }),
              concurrency: config.get('QUEUE_CONCURRENCY', { infer: true }),
              waitTimeSeconds: 20,
              visibilityTimeoutSeconds: 60,
            };
          },
        },
        {
          provide: SQS_CLIENT,
          inject: [QUEUE_OPTIONS],
          useFactory: (options: QueueOptions) => new SQSClient(clientOptions(options)),
        },
        ProcessedMessagesStore,
        QueueService,
      ],
      exports: [QueueService, QUEUE_OPTIONS],
    };
  }
}
