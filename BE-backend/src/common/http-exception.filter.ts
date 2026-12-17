import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { REQUEST_ID_HEADER } from './request-id.js';

/** The one error body every API response uses. */
export interface ErrorBody {
  statusCode: number;
  error: string;
  /** A message, or a list of validation messages ("field: problem"). */
  message: string | string[];
  path: string;
  requestId?: string;
  timestamp: string;
}

/**
 * Maps every thrown error to ErrorBody. HttpExceptions (validation, guards, throttler,
 * NotFoundException...) keep their status and message; anything else is logged and
 * answered as a generic 500 so internals never reach the client.
 * Headers set before the throw (Retry-After, WWW-Authenticate) are kept.
 */
@Catch()
export class HttpExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger(HttpExceptionFilter.name);

  catch(exception: unknown, host: ArgumentsHost) {
    const http = host.switchToHttp();
    const req = http.getRequest<Request>();
    const res = http.getResponse<Response>();

    const { statusCode, error, message } = this.describe(exception);
    const requestId = res.getHeader(REQUEST_ID_HEADER) as string | undefined;

    if (statusCode >= 500) {
      this.logger.error('Unhandled error', {
        requestId,
        method: req.method,
        path: req.path,
        error:
          exception instanceof Error
            ? { name: exception.name, message: exception.message, stack: exception.stack }
            : exception,
      });
    }

    const body: ErrorBody = {
      statusCode,
      error,
      message,
      path: req.originalUrl,
      requestId,
      timestamp: new Date().toISOString(),
    };
    res.status(statusCode).json(body);
  }

  private describe(exception: unknown): Pick<ErrorBody, 'statusCode' | 'error' | 'message'> {
    if (!(exception instanceof HttpException)) {
      return {
        statusCode: HttpStatus.INTERNAL_SERVER_ERROR,
        error: 'Internal Server Error',
        message: 'Internal server error',
      };
    }

    const statusCode = exception.getStatus();
    const response = exception.getResponse();
    const fallbackError = HttpStatus[statusCode]
      ? HttpStatus[statusCode]
          .toLowerCase()
          .split('_')
          .map((word) => word[0].toUpperCase() + word.slice(1))
          .join(' ')
      : 'Error';

    if (typeof response === 'string') {
      return { statusCode, error: fallbackError, message: response };
    }

    const { error, message } = response as { error?: string; message?: string | string[] };
    return {
      statusCode,
      error: error ?? fallbackError,
      message: message ?? exception.message,
    };
  }
}
