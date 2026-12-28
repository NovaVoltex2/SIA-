import {
  ConsoleLogger,
  StandardSchemaValidationPipe,
  VersioningType,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import helmet from 'helmet';
import { HttpExceptionFilter } from './common/http-exception.filter.js';
import { requestId } from './common/request-id.js';
import type { Env } from './config/env.schema.js';
import { rawJsonBody } from './whatsapp/webhook-body.middleware.js';
import { MAX_WEBHOOK_BODY_BYTES, WHATSAPP_WEBHOOK_PATH } from './whatsapp/whatsapp.types.js';

export const API_PREFIX = 'api';
/** Routes outside /api/v1: probes for the platform. */
const UNPREFIXED = ['health', 'ready'];

/** Keys masked in structured log params (not in message strings: never interpolate secrets). */
const REDACTED_LOG_KEYS = [
  'password',
  'passwordHash',
  'authorization',
  'cookie',
  'token',
  'accessToken',
  'refreshToken',
  'secret',
  'apiKey',
  'otp',
];

/** JSON lines in production (CloudWatch, Observe), readable lines locally. */
export function createLogger(nodeEnv = process.env.NODE_ENV) {
  const production = nodeEnv === 'production';
  return new ConsoleLogger({
    json: production,
    colors: !production,
    logLevels: production
      ? ['log', 'warn', 'error', 'fatal']
      : ['log', 'warn', 'error', 'fatal', 'debug'],
    redact: REDACTED_LOG_KEYS,
  });
}

/**
 * Everything that shapes HTTP behaviour, shared by main.ts and the e2e tests
 * so the tests exercise the same app that runs in production.
 */
export function configureApp(app: NestExpressApplication) {
  const config = app.get<ConfigService<Env, true>>(ConfigService);

  // Behind Cloudflare + App Runner, req.ip must be the client's address (rate limits, audit logs).
  app.set('trust proxy', config.get('TRUST_PROXY', { infer: true }));
  app.disable('x-powered-by');

  app.use(requestId);
  app.use(helmet());
  const origins = config.get('CORS_ORIGINS', { infer: true });
  app.enableCors({
    origin: origins.length > 0 ? origins : false,
    credentials: true,
    exposedHeaders: ['x-request-id', 'retry-after', 'content-disposition'],
  });
  // The WhatsApp webhook keeps its raw bytes (signature check) and takes larger bodies (base64
  // media); registered first, so the global parser skips it.
  app.use(WHATSAPP_WEBHOOK_PATH, rawJsonBody(MAX_WEBHOOK_BODY_BYTES));
  app.useBodyParser('json', { limit: '100kb' });

  // /api/v1/<resource>; probes stay at /health and /ready.
  app.setGlobalPrefix(API_PREFIX, { exclude: UNPREFIXED });
  app.enableVersioning({ type: VersioningType.URI, defaultVersion: '1' });

  app.useGlobalPipes(new StandardSchemaValidationPipe());
  app.useGlobalFilters(new HttpExceptionFilter());

  if (config.get('SWAGGER_ENABLED', { infer: true })) {
    setupSwagger(app);
  }

  app.enableShutdownHooks();
  return app;
}

function setupSwagger(app: NestExpressApplication) {
  const document = new DocumentBuilder()
    .setTitle('SIA API')
    .setDescription(
      'Student Intelligence & Assistance backend. Errors share one body: ' +
        '{ statusCode, error, message, path, requestId, timestamp }.',
    )
    .setVersion('1')
    .addBearerAuth()
    .build();

  SwaggerModule.setup('docs', app, () => {
    const doc = SwaggerModule.createDocument(app, document);
    // setup() serves the document outside Nest's router, so it doesn't list itself.
    doc.paths['/docs-json'] = {
      get: {
        tags: ['docs'],
        summary: 'This OpenAPI document (used to generate the frontend client)',
        responses: { '200': { description: 'The OpenAPI document' } },
      },
    };
    return doc;
  });
}
