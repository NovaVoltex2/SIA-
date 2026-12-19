import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import { createServer } from 'node:http';
import { createLogger } from './app.setup.js';
import type { Env } from './config/env.schema.js';
import { ObserveInstrument } from './observe.js';
import { WorkerModule } from './worker.module.js';

/**
 * The worker: consumes the SQS queues and runs scheduled jobs (`pnpm run start:worker`).
 * A Nest application context, no API. App Runner needs an HTTP health check, so a bare
 * `node:http` server on `PORT` answers `GET /health` (200, or 503 while shutting down) and
 * 404 to everything else.
 */
async function bootstrap() {
  const logger = new Logger('Worker');
  const app = await NestFactory.createApplicationContext(WorkerModule, {
    instrument: ObserveInstrument,
    logger: createLogger(),
  });
  await app.init();

  let shuttingDown = false;
  const server = createServer((req, res) => {
    const path = (req.url ?? '').split('?')[0];
    if (req.method === 'GET' && path === '/health') {
      res.writeHead(shuttingDown ? 503 : 200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ status: shuttingDown ? 'shutting_down' : 'ok' }));
      return;
    }
    res.writeHead(404, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ statusCode: 404, error: 'Not Found' }));
  });
  const port = app.get<ConfigService<Env, true>>(ConfigService).get('PORT', { infer: true });
  server.listen(port, '0.0.0.0', () => logger.log(`Worker running; health check on port ${port}`));

  const shutdown = async (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    logger.log(`${signal}: stopping consumers and jobs`);
    try {
      // Stops receiving, waits for messages in flight, releases job leases, closes MongoDB.
      await app.close();
    } catch (error) {
      logger.error(`Shutdown failed: ${(error as Error).message}`);
      process.exitCode = 1;
    }
    server.close();
    server.closeAllConnections();
  };
  process.once('SIGTERM', () => void shutdown('SIGTERM'));
  process.once('SIGINT', () => void shutdown('SIGINT'));
}

await bootstrap();
