import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Param, Post } from '@nestjs/common';
import {
  CreateAssistantConversationBodySchema,
  SendAssistantMessageBodySchema,
  type AssistantConversation,
  type AssistantConversationSummary,
  type AssistantProposalDecisionResponse,
  type AssistantStatus,
  type CreateAssistantConversationBody,
  type SendAssistantMessageBody,
  type SendAssistantMessageResponse,
} from '@aether/shared';
import { z } from 'zod';
import { ZodValidationPipe } from '../../common/zod-validation.pipe.js';
import { AssistantService } from './assistant.service.js';

/** Conversation and proposal ids are opaque (UUIDs); anything else cannot exist. */
const idPipe = new ZodValidationPipe(z.string().min(1).max(64));
/** The body is optional: no body means no title. */
const createPipe = new ZodValidationPipe(
  z.preprocess((body) => body ?? {}, CreateAssistantConversationBodySchema),
);
const sendPipe = new ZodValidationPipe(SendAssistantMessageBodySchema);

@Controller('assistant')
export class AssistantController {
  constructor(private readonly assistant: AssistantService) {}

  /** Which brain answers, for the UI badge. */
  @Get('status')
  status(): AssistantStatus {
    return this.assistant.status();
  }

  @Post('conversations')
  create(@Body(createPipe) body: CreateAssistantConversationBody): Promise<AssistantConversation> {
    return this.assistant.createConversation(body.title);
  }

  @Get('conversations')
  list(): Promise<AssistantConversationSummary[]> {
    return this.assistant.listConversations();
  }

  @Get('conversations/:id')
  get(@Param('id', idPipe) id: string): Promise<AssistantConversation> {
    return this.assistant.getConversation(id);
  }

  @Delete('conversations/:id')
  @HttpCode(HttpStatus.NO_CONTENT)
  remove(@Param('id', idPipe) id: string): Promise<void> {
    return this.assistant.deleteConversation(id);
  }

  @Post('conversations/:id/messages')
  @HttpCode(HttpStatus.OK)
  send(
    @Param('id', idPipe) id: string,
    @Body(sendPipe) body: SendAssistantMessageBody,
  ): Promise<SendAssistantMessageResponse> {
    return this.assistant.send(id, body);
  }

  @Post('proposals/:id/confirm')
  @HttpCode(HttpStatus.OK)
  async confirm(@Param('id', idPipe) id: string): Promise<AssistantProposalDecisionResponse> {
    return { proposal: await this.assistant.confirm(id) };
  }

  @Post('proposals/:id/reject')
  @HttpCode(HttpStatus.OK)
  async reject(@Param('id', idPipe) id: string): Promise<AssistantProposalDecisionResponse> {
    return { proposal: await this.assistant.reject(id) };
  }
}
