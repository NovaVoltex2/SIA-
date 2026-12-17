import {
  ArgumentsHost,
  BadRequestException,
  HttpException,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { ThrottlerException } from '@nestjs/throttler';
import { HttpExceptionFilter } from './http-exception.filter.js';

function hostFor(requestId?: string) {
  const res = {
    status: vi.fn().mockReturnThis(),
    json: vi.fn().mockReturnThis(),
    getHeader: vi.fn().mockReturnValue(requestId),
  };
  const req = { method: 'GET', path: '/api/v1/things', originalUrl: '/api/v1/things?x=1' };
  const host = {
    switchToHttp: () => ({ getRequest: () => req, getResponse: () => res }),
  } as unknown as ArgumentsHost;
  return { host, res };
}

describe('HttpExceptionFilter', () => {
  const filter = new HttpExceptionFilter();

  it('keeps the status and message of an HttpException', () => {
    const { host, res } = hostFor('req-1');
    filter.catch(new NotFoundException('Request not found'), host);

    expect(res.status).toHaveBeenCalledWith(404);
    expect(res.json).toHaveBeenCalledWith(
      expect.objectContaining({
        statusCode: 404,
        error: 'Not Found',
        message: 'Request not found',
        path: '/api/v1/things?x=1',
        requestId: 'req-1',
      }),
    );
  });

  it('keeps validation messages as a list', () => {
    const { host, res } = hostFor();
    filter.catch(new BadRequestException(['title: Required', 'limit: Too big']), host);

    expect(res.json).toHaveBeenCalledWith(
      expect.objectContaining({
        statusCode: 400,
        error: 'Bad Request',
        message: ['title: Required', 'limit: Too big'],
      }),
    );
  });

  it('names the error for a string-bodied exception', () => {
    const { host, res } = hostFor();
    filter.catch(new ThrottlerException(), host);

    expect(res.status).toHaveBeenCalledWith(429);
    expect(res.json).toHaveBeenCalledWith(
      expect.objectContaining({ statusCode: 429, error: 'Too Many Requests' }),
    );
  });

  it('hides unexpected errors behind a generic 500 and logs them', () => {
    const log = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => {});
    const { host, res } = hostFor('req-2');
    filter.catch(new Error('connection string mongodb://user:pw@host leaked'), host);

    expect(res.status).toHaveBeenCalledWith(500);
    const body = res.json.mock.calls[0][0];
    expect(body).toMatchObject({
      statusCode: 500,
      error: 'Internal Server Error',
      message: 'Internal server error',
    });
    expect(JSON.stringify(body)).not.toContain('mongodb://');
    expect(log).toHaveBeenCalled();
    log.mockRestore();
  });

  it('treats a custom HttpException status without a known name', () => {
    const { host, res } = hostFor();
    filter.catch(new HttpException('Teapot', 499), host);
    expect(res.json).toHaveBeenCalledWith(
      expect.objectContaining({ statusCode: 499, error: 'Error', message: 'Teapot' }),
    );
  });
});
