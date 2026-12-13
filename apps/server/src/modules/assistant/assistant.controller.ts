import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Param, Post } from '@nestjs/common';
import {
  type AuthUser,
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
import { CurrentUser, RequireUser, SignedInUser } from '../auth/current-user.js';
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

  /** Which brain answers, for the UI badge. Public: guests see it before signing in. */
  @Get('status')
  status(@CurrentUser() user: AuthUser | null): Promise<AssistantStatus> {
    return this.assistant.status(user?.id ?? null);
  }

  @Post('conversations')
  @RequireUser()
  create(
    @Body(createPipe) body: CreateAssistantConversationBody,
    @SignedInUser() user: AuthUser,
  ): Promise<AssistantConversation> {
    return this.assistant.createConversation(user.id, body.title);
  }

  @Get('conversations')
  @RequireUser()
  list(@SignedInUser() user: AuthUser): Promise<AssistantConversationSummary[]> {
    return this.assistant.listConversations(user.id);
  }

  @Get('conversations/:id')
  @RequireUser()
  get(
    @Param('id', idPipe) id: string,
    @SignedInUser() user: AuthUser,
  ): Promise<AssistantConversation> {
    return this.assistant.getConversation(user.id, id);
  }

  @Delete('conversations/:id')
  @RequireUser()
  @HttpCode(HttpStatus.NO_CONTENT)
  remove(@Param('id', idPipe) id: string, @SignedInUser() user: AuthUser): Promise<void> {
    return this.assistant.deleteConversation(user.id, id);
  }

  @Post('conversations/:id/messages')
  @RequireUser()
  @HttpCode(HttpStatus.OK)
  send(
    @Param('id', idPipe) id: string,
    @Body(sendPipe) body: SendAssistantMessageBody,
    @SignedInUser() user: AuthUser,
  ): Promise<SendAssistantMessageResponse> {
    return this.assistant.send(user.id, id, body);
  }

  @Post('proposals/:id/confirm')
  @RequireUser()
  @HttpCode(HttpStatus.OK)
  async confirm(
    @Param('id', idPipe) id: string,
    @SignedInUser() user: AuthUser,
  ): Promise<AssistantProposalDecisionResponse> {
    return { proposal: await this.assistant.confirm(user.id, id) };
  }

  @Post('proposals/:id/reject')
  @RequireUser()
  @HttpCode(HttpStatus.OK)
  async reject(
    @Param('id', idPipe) id: string,
    @SignedInUser() user: AuthUser,
  ): Promise<AssistantProposalDecisionResponse> {
    return { proposal: await this.assistant.reject(user.id, id) };
  }
}
