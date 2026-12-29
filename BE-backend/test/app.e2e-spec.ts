import { ApiExcludeController } from '@nestjs/swagger';
import { Controller, Get } from '@nestjs/common';
import { Public } from '@nestjs/authentication';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { Throttle } from '@nestjs/throttler';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { configureApp, createLogger } from '../src/app.setup.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** Test-only public route with a tiny limit, to see the global rate limit at work. */
@Public()
@ApiExcludeController()
@Controller('throttle-probe')
class ThrottleProbeController {
  @Get()
  @Throttle({ default: { limit: 2, ttl: 60_000 } })
  ping() {
    return { ok: true };
  }
}

describe('App (e2e)', () => {
  let app: NestExpressApplication;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
      controllers: [ThrottleProbeController],
    }).compile();
    app = moduleRef.createNestApplication<NestExpressApplication>({
      logger: createLogger('test'),
    });
    configureApp(app);
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  describe('probes', () => {
    it('GET /health answers 200 without touching dependencies', async () => {
      const res = await request(app.getHttpServer()).get('/health').expect(200);
      expect(res.body).toEqual({ status: 'ok' });
    });

    it('GET /ready reports MongoDB as up', async () => {
      const res = await request(app.getHttpServer()).get('/ready').expect(200);
      expect(res.body).toMatchObject({
        status: 'ok',
        info: { database: { status: 'up' } },
      });
    });

    it('keeps probes out of the /api/v1 prefix', async () => {
      await request(app.getHttpServer()).get('/api/v1/health').expect(404);
    });
  });

  describe('errors', () => {
    it('answers unknown routes with the shared error body and the request id', async () => {
      const res = await request(app.getHttpServer()).get('/api/v1/nope').expect(404);
      expect(res.body).toMatchObject({
        statusCode: 404,
        error: 'Not Found',
        path: '/api/v1/nope',
        requestId: res.headers['x-request-id'],
      });
      expect(typeof res.body.message).toBe('string');
      expect(Date.parse(res.body.timestamp)).not.toBeNaN();
    });

    it('answers malformed JSON with 400', async () => {
      const res = await request(app.getHttpServer())
        .post('/api/v1/anything')
        .set('content-type', 'application/json')
        .send('{"broken":')
        .expect(400);
      expect(res.body.statusCode).toBe(400);
    });
  });

  describe('rate limiting', () => {
    it('answers 429 with Retry-After and the shared error body once the limit is reached', async () => {
      const server = app.getHttpServer();
      await request(server).get('/api/v1/throttle-probe').expect(200);
      await request(server).get('/api/v1/throttle-probe').expect(200);
      const res = await request(server).get('/api/v1/throttle-probe').expect(429);

      expect(Number(res.headers['retry-after'])).toBeGreaterThan(0);
      expect(res.body).toMatchObject({
        statusCode: 429,
        error: 'Too Many Requests',
        requestId: res.headers['x-request-id'],
      });
    });
  });

  describe('request ids', () => {
    it('generates one when the client sends none', async () => {
      const res = await request(app.getHttpServer()).get('/health');
      expect(res.headers['x-request-id']).toMatch(UUID);
    });

    it('reuses a well-formed incoming id', async () => {
      const res = await request(app.getHttpServer())
        .get('/health')
        .set('x-request-id', 'cf-ray.abc-123');
      expect(res.headers['x-request-id']).toBe('cf-ray.abc-123');
    });

    it('replaces an id that could inject into logs or headers', async () => {
      const res = await request(app.getHttpServer())
        .get('/health')
        .set('x-request-id', 'bad id;<script>');
      expect(res.headers['x-request-id']).toMatch(UUID);
    });
  });

  describe('security headers and CORS', () => {
    it('sets helmet headers and hides the framework', async () => {
      const res = await request(app.getHttpServer()).get('/health');
      expect(res.headers['x-content-type-options']).toBe('nosniff');
      expect(res.headers['x-powered-by']).toBeUndefined();
    });

    it('allows the configured frontend origin', async () => {
      const res = await request(app.getHttpServer())
        .get('/health')
        .set('origin', 'http://localhost:5173');
      expect(res.headers['access-control-allow-origin']).toBe('http://localhost:5173');
    });

    it('does not allow other origins', async () => {
      const res = await request(app.getHttpServer())
        .get('/health')
        .set('origin', 'https://evil.example.com');
      expect(res.headers['access-control-allow-origin']).toBeUndefined();
    });
  });

  describe('OpenAPI', () => {
    it('serves the document, listing the probes and itself', async () => {
      const res = await request(app.getHttpServer()).get('/docs-json').expect(200);
      expect(res.body.openapi).toMatch(/^3\./);
      expect(res.body.info.title).toBe('SIA API');
      expect(Object.keys(res.body.paths)).toEqual(
        expect.arrayContaining(['/health', '/ready', '/docs-json']),
      );
    });

    it('gives every route a short title (@ApiOperation summary)', async () => {
      const res = await request(app.getHttpServer()).get('/docs-json').expect(200);
      const paths = res.body.paths as Record<string, Record<string, { summary?: string }>>;
      const untitled = Object.entries(paths).flatMap(([path, operations]) =>
        Object.entries(operations)
          .filter(([, { summary }]) => !summary || summary.length > 70)
          .map(([method]) => `${method.toUpperCase()} ${path}`),
      );
      expect(untitled).toEqual([]);
    });

    it('serves Swagger UI at /docs', async () => {
      const res = await request(app.getHttpServer()).get('/docs').redirects(1).expect(200);
      expect(res.text).toContain('swagger');
    });
  });
});
