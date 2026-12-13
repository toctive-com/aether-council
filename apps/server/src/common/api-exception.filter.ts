import { Catch, HttpStatus, type ArgumentsHost, type ExceptionFilter } from '@nestjs/common';
import type { FastifyReply } from 'fastify';
import {
  SessionCommandError,
  type SessionCommandErrorCode,
} from '../orchestrator/council-session.js';
import type { ApiErrorBody } from './api-error.js';

const COMMAND_STATUS: Record<SessionCommandErrorCode, HttpStatus> = {
  INVALID_STATE: HttpStatus.CONFLICT,
  NO_PENDING_PING: HttpStatus.CONFLICT,
  HEAD_BUSY: HttpStatus.CONFLICT,
  UNKNOWN_AGENT: HttpStatus.UNPROCESSABLE_ENTITY,
  EMPTY_MESSAGE: HttpStatus.UNPROCESSABLE_ENTITY,
};

/** Maps orchestrator command errors to HTTP, keeping the `{ error, message }` body shape. */
@Catch(SessionCommandError)
export class SessionCommandErrorFilter implements ExceptionFilter<SessionCommandError> {
  catch(exception: SessionCommandError, host: ArgumentsHost): void {
    const reply = host.switchToHttp().getResponse<FastifyReply>();
    const body: ApiErrorBody = { error: exception.code, message: exception.message };
    void reply.status(COMMAND_STATUS[exception.code]).send(body);
  }
}
