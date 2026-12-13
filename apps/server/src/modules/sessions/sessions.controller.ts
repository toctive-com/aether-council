import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import type { OutgoingHttpHeaders } from 'node:http';
import type { AuthUser, CouncilEvent } from '@aether/shared';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { ZodValidationPipe } from '../../common/zod-validation.pipe.js';
import { CurrentUser } from '../auth/current-user.js';
import { SessionsService, type SessionDetail } from './sessions.service.js';
import {
  AfterSeq,
  AgentBody,
  CreateSessionBody,
  MessageBody,
  PacingBody,
  SpotlightBody,
} from './sessions.dto.js';
import { END_FRAME, SseConnection, formatEventFrame } from './sse.js';

const HEARTBEAT_MS = 15_000;
const afterPipe = new ZodValidationPipe(AfterSeq);

function definedHeaders(
  headers: Record<string, string | number | string[] | undefined>,
): OutgoingHttpHeaders {
  return Object.fromEntries(Object.entries(headers).filter(([, v]) => v !== undefined));
}

/** Terminal events after which a stream has nothing more to send. */
function isTerminal(event: CouncilEvent): boolean {
  return (
    event.type === 'session:completed' ||
    (event.type === 'session:error' && !event.payload.recoverable)
  );
}

@Controller('sessions')
export class SessionsController {
  constructor(private readonly sessions: SessionsService) {}

  @Post()
  create(
    @Body(new ZodValidationPipe(CreateSessionBody)) body: CreateSessionBody,
    @CurrentUser() user: AuthUser | null,
  ): Promise<SessionDetail> {
    return this.sessions.create(body, user?.id ?? null);
  }

  @Get()
  list(@CurrentUser() user: AuthUser | null) {
    return this.sessions.list(user?.id ?? null);
  }

  @Get(':id')
  detail(@Param('id') id: string, @CurrentUser() user: AuthUser | null): Promise<SessionDetail> {
    return this.sessions.detail(id, user?.id ?? null);
  }

  @Post(':id/spotlight')
  @HttpCode(HttpStatus.NO_CONTENT)
  async spotlight(
    @Param('id') id: string,
    @Body(new ZodValidationPipe(SpotlightBody)) body: { agentId: string | null },
    @CurrentUser() user: AuthUser | null,
  ): Promise<void> {
    (await this.sessions.command(id, user?.id ?? null)).spotlight(body.agentId);
  }

  /** Accepted: agents answer asynchronously; follow the stream for their replies. */
  @Post(':id/messages')
  @HttpCode(HttpStatus.ACCEPTED)
  async message(
    @Param('id') id: string,
    @Body(new ZodValidationPipe(MessageBody)) body: { text: string },
    @CurrentUser() user: AuthUser | null,
  ): Promise<void> {
    const session = await this.sessions.command(id, user?.id ?? null);
    this.sessions.runInBackground(id, session.sendUserMessage(body.text));
  }

  /**
   * Asks the Head of Council in the private chat. Accepted: its reply (and anything it does
   * on the floor) arrives on the stream. 409 HEAD_BUSY while it is still answering.
   */
  @Post(':id/head')
  @HttpCode(HttpStatus.ACCEPTED)
  async askHead(
    @Param('id') id: string,
    @Body(new ZodValidationPipe(MessageBody)) body: { text: string },
    @CurrentUser() user: AuthUser | null,
  ): Promise<void> {
    const session = await this.sessions.command(id, user?.id ?? null);
    this.sessions.runInBackground(id, session.askHead(body.text));
  }

  @Post(':id/invite')
  @HttpCode(HttpStatus.ACCEPTED)
  async invite(
    @Param('id') id: string,
    @Body(new ZodValidationPipe(AgentBody)) body: { agentId: string },
    @CurrentUser() user: AuthUser | null,
  ): Promise<void> {
    const session = await this.sessions.command(id, user?.id ?? null);
    this.sessions.runInBackground(id, session.invite(body.agentId));
  }

  @Post(':id/dismiss')
  @HttpCode(HttpStatus.NO_CONTENT)
  async dismiss(
    @Param('id') id: string,
    @Body(new ZodValidationPipe(AgentBody)) body: { agentId: string },
    @CurrentUser() user: AuthUser | null,
  ): Promise<void> {
    (await this.sessions.command(id, user?.id ?? null)).dismissPing(body.agentId);
  }

  @Post(':id/pacing')
  @HttpCode(HttpStatus.NO_CONTENT)
  async pacing(
    @Param('id') id: string,
    @Body(new ZodValidationPipe(PacingBody)) body: PacingBody,
    @CurrentUser() user: AuthUser | null,
  ): Promise<void> {
    await this.sessions.setPacing(id, body, user?.id ?? null);
  }

  @Post(':id/close')
  @HttpCode(HttpStatus.NO_CONTENT)
  async close(@Param('id') id: string, @CurrentUser() user: AuthUser | null): Promise<void> {
    await this.sessions.close(id, user?.id ?? null);
  }

  /**
   * Server-Sent Events. Replays everything after `Last-Event-ID` (or `?after=`), then tails
   * live events. Ends with an `end` event once the session can produce nothing more.
   * Written to the raw reply so replay, heartbeats and backpressure stay under our control.
   */
  @Get(':id/stream')
  async stream(
    @Param('id') id: string,
    @Headers('last-event-id') lastEventIdHeader: string | undefined,
    @Query('after', afterPipe) after: number | undefined,
    @Req() request: FastifyRequest,
    @Res() reply: FastifyReply,
    @CurrentUser() user: AuthUser | null,
  ): Promise<void> {
    const lastEventId = afterPipe.transform(lastEventIdHeader);
    const afterSeq = lastEventId ?? after ?? 0;
    const source = await this.sessions.openEventSource(id, afterSeq, user?.id ?? null);

    reply.hijack();
    const raw = reply.raw;
    raw.writeHead(HttpStatus.OK, {
      ...definedHeaders(reply.getHeaders()), // keeps CORS headers set by the Fastify CORS hook
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-cache, no-transform',
      connection: 'keep-alive',
      'x-accel-buffering': 'no',
    });
    const connection = new SseConnection(raw);
    connection.write('retry: 2000\n\n');

    let lastSent = afterSeq;
    let finished = false;
    let unsubscribe: () => void = () => {};
    const heartbeat = setInterval(() => connection.comment('keep-alive'), HEARTBEAT_MS);

    let untrack: () => void = () => {};
    const finish = () => {
      if (finished) return;
      finished = true;
      clearInterval(heartbeat);
      unsubscribe();
      untrack();
      connection.write(END_FRAME);
      connection.end();
    };
    untrack = this.sessions.trackStream(finish);
    const send = (event: CouncilEvent) => {
      if (finished || event.seq <= lastSent) return;
      connection.write(formatEventFrame(event));
      lastSent = event.seq;
      if (isTerminal(event)) finish();
    };

    // Subscribe before replaying; anything that arrives meanwhile is de-duplicated by seq.
    const pending: CouncilEvent[] = [];
    let replaying = true;
    if (source.live && source.subscribe) {
      unsubscribe = source.subscribe((event) => (replaying ? pending.push(event) : send(event)));
    }
    for (const event of source.replay) send(event);
    replaying = false;
    for (const event of pending) send(event);
    if (!source.live) finish();

    request.raw.on('close', () => {
      finished = true;
      clearInterval(heartbeat);
      unsubscribe();
      untrack();
    });
  }
}
