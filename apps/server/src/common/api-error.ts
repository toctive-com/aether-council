import { HttpException, HttpStatus } from '@nestjs/common';

export interface ApiIssue {
  path: string;
  message: string;
}

/** Every error response has this shape: a stable machine code plus a human message. */
export interface ApiErrorBody {
  error: string;
  message: string;
  issues?: ApiIssue[];
}

export class ApiError extends HttpException {
  constructor(status: HttpStatus, code: string, message: string, issues?: ApiIssue[]) {
    const body: ApiErrorBody = { error: code, message, ...(issues ? { issues } : {}) };
    super(body, status);
  }

  static notFound(code: string, message: string) {
    return new ApiError(HttpStatus.NOT_FOUND, code, message);
  }

  static conflict(code: string, message: string) {
    return new ApiError(HttpStatus.CONFLICT, code, message);
  }

  static unauthorized(code: string, message: string) {
    return new ApiError(HttpStatus.UNAUTHORIZED, code, message);
  }

  static tooManyRequests(code: string, message: string) {
    return new ApiError(HttpStatus.TOO_MANY_REQUESTS, code, message);
  }

  static forbidden(code: string, message: string) {
    return new ApiError(HttpStatus.FORBIDDEN, code, message);
  }

  static invalid(message: string, issues?: ApiIssue[]) {
    return new ApiError(HttpStatus.UNPROCESSABLE_ENTITY, 'VALIDATION_FAILED', message, issues);
  }
}
