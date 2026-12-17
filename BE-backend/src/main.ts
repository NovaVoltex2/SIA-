import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { AppModule } from './app.module.js';
import { configureApp, createLogger } from './app.setup.js';
import type { Env } from './config/env.schema.js';
import { ObserveInstrument } from './observe.js';

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    instrument: ObserveInstrument,
    logger: createLogger(),
    // Keeps req.rawBody for webhook signature checks (WhatsApp, Phase 4).
    rawBody: true,
  });
  configureApp(app);

  // Keep idle connections open longer than the load balancer does, or it gets resets (502s).
  const server = app.getHttpServer();
  server.keepAliveTimeout = 65_000;
  server.headersTimeout = 66_000;

  const port = app.get<ConfigService<Env, true>>(ConfigService).get('PORT', { infer: true });
  await app.listen(port, '0.0.0.0');
  Logger.log(`Listening on port ${port}`, 'Bootstrap');
}

await bootstrap();
