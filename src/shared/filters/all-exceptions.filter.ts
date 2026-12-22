import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import { Request, Response } from 'express';
import { SentryExceptionCaptured } from '@sentry/nestjs';
import { ErrorCode } from '../errors/error-codes';

interface NormalizedError {
  status: number;
  code: ErrorCode;
  params?: Record<string, unknown>;
  errors?: unknown;
}

const DEFAULT_CODES: Record<number, ErrorCode> = {
  [HttpStatus.BAD_REQUEST]: ErrorCode.REQUEST_INVALID,
  [HttpStatus.UNAUTHORIZED]: ErrorCode.AUTH_UNAUTHORIZED,
  [HttpStatus.FORBIDDEN]: ErrorCode.AUTH_FORBIDDEN,
  [HttpStatus.NOT_FOUND]: ErrorCode.RESOURCE_NOT_FOUND,
  [HttpStatus.CONFLICT]: ErrorCode.RESOURCE_CONFLICT,
  [HttpStatus.TOO_MANY_REQUESTS]: ErrorCode.THROTTLE_EXCEEDED,
  [HttpStatus.INTERNAL_SERVER_ERROR]: ErrorCode.INTERNAL_ERROR,
};

/**
 * Fallback mapping for exceptions raised outside our services (framework
 * defaults, Multer, Passport, legacy messages that were not migrated yet).
 */
const LEGACY_MESSAGES: Array<{
  match: RegExp;
  code: ErrorCode;
  status?: number;
}> = [
  { match: /^Unauthorized$/i, code: ErrorCode.AUTH_UNAUTHORIZED },
  { match: /^Forbidden resource$/i, code: ErrorCode.AUTH_FORBIDDEN },
  { match: /^Not Found$/i, code: ErrorCode.RESOURCE_NOT_FOUND },
  { match: /^Bad Request$/i, code: ErrorCode.REQUEST_INVALID },
  { match: /^Internal server error$/i, code: ErrorCode.INTERNAL_ERROR },
  {
    match: /^Only image files are allowed$/i,
    code: ErrorCode.UPLOAD_INVALID_FILE_TYPE,
    status: HttpStatus.BAD_REQUEST,
  },
  {
    match: /^File too large$/i,
    code: ErrorCode.UPLOAD_FILE_TOO_LARGE,
    status: HttpStatus.PAYLOAD_TOO_LARGE,
  },
  {
    match: /^Invalid variants JSON/i,
    code: ErrorCode.VALIDATION_INVALID,
    status: HttpStatus.BAD_REQUEST,
  },
];

const legacyMatch = (message: string) =>
  LEGACY_MESSAGES.find((entry) => entry.match.test(message));

@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger(AllExceptionsFilter.name);

  @SentryExceptionCaptured()
  catch(exception: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const response = ctx.getResponse<Response>();
    const request = ctx.getRequest<Request>();

    // Nothing can be sent if a response (e.g. a file stream) already started.
    if (response.headersSent) {
      return;
    }

    const normalized = this.normalize(exception);

    if (normalized.status >= 500) {
      this.logger.error(
        `${request.method} ${request.url} failed with ${normalized.code}`,
        exception instanceof Error ? exception.stack : String(exception),
      );
    }

    response.status(normalized.status).json({
      statusCode: normalized.status,
      code: normalized.code,
      ...(normalized.params ? { params: normalized.params } : {}),
      ...(normalized.errors ? { errors: normalized.errors } : {}),
      // Kept for backwards compatibility; the frontend translates `code`.
      message: normalized.code,
      timestamp: new Date().toISOString(),
      path: request.url,
    });
  }

  private normalize(exception: unknown): NormalizedError {
    if (!(exception instanceof HttpException)) {
      if (exception instanceof Error) {
        const legacy = legacyMatch(exception.message);
        if (legacy) {
          return {
            status: legacy.status ?? HttpStatus.INTERNAL_SERVER_ERROR,
            code: legacy.code,
          };
        }
      }

      return {
        status: HttpStatus.INTERNAL_SERVER_ERROR,
        code: ErrorCode.INTERNAL_ERROR,
      };
    }

    const status = exception.getStatus();
    const body = exception.getResponse();

    if (typeof body === 'string') {
      const legacy = legacyMatch(body);
      return {
        status: legacy?.status ?? status,
        code: legacy?.code ?? DEFAULT_CODES[status] ?? ErrorCode.INTERNAL_ERROR,
      };
    }

    if (body && typeof body === 'object') {
      const record = body as Record<string, unknown>;

      if (typeof record.code === 'string') {
        return {
          status,
          code: record.code as ErrorCode,
          params:
            record.params && typeof record.params === 'object'
              ? (record.params as Record<string, unknown>)
              : undefined,
          errors: record.errors,
        };
      }

      const rawMessage = record.message;
      const message = Array.isArray(rawMessage)
        ? rawMessage.map(String).join(' ')
        : typeof rawMessage === 'string'
          ? rawMessage
          : '';

      const legacy = message ? legacyMatch(message) : undefined;

      if (Array.isArray(rawMessage)) {
        return { status, code: ErrorCode.VALIDATION_ERROR };
      }

      return {
        status: legacy?.status ?? status,
        code: legacy?.code ?? DEFAULT_CODES[status] ?? ErrorCode.INTERNAL_ERROR,
      };
    }

    return {
      status,
      code: DEFAULT_CODES[status] ?? ErrorCode.INTERNAL_ERROR,
    };
  }
}
