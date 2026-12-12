import { HttpStatus, Inject, Injectable, Logger } from '@nestjs/common';
import type {
  AssistantConversation,
  AssistantConversationSummary,
  AssistantProposal,
  AssistantStatus,
  SendAssistantMessageBody,
  SendAssistantMessageResponse,
} from '@aether/shared';
import { ApiError, type ApiErrorBody } from '../../common/api-error.js';
import { ASSISTANT_BRAIN } from '../../common/tokens.js';
import type { AssistantBrain, AssistantTurn } from '../../assistant/brain.js';
import { KeyedQueue } from '../../assistant/keyed-queue.js';
import { MODE_LABELS } from '../../assistant/links.js';
import {
  createToolbox,
  type AssistantDataSource,
  type AssistantSessionInfo,
} from '../../assistant/tools.js';
import {
  AssistantRepository,
  type ConversationRecord,
  type ProposalDecision,
} from '../../persistence/assistant-repository.js';
import { CouncilsRepository } from '../../persistence/councils-repository.js';
import { SessionsRepository, type SessionRecord } from '../../persistence/sessions-repository.js';
import { SessionsService } from '../sessions/sessions.service.js';

/** Longest automatic title, taken from the first user message. */
const TITLE_LENGTH = 60;

/** "Design a council for launch reviews with legal…" — cut on a word boundary. */
export function titleFrom(text: string): string {
  const flat = text.replace(/\s+/g, ' ').trim();
  if (flat.length <= TITLE_LENGTH) return flat;
  const cut = flat.slice(0, TITLE_LENGTH - 1);
  const space = cut.lastIndexOf(' ');
  return `${(space > TITLE_LENGTH / 2 ? cut.slice(0, space) : cut).trimEnd()}…`;
}

const BRAIN_FAILURE =
  'Something went wrong on my side while answering. Nothing was changed. Please try again.';

/** How applying a confirmed proposal went: the decision to store and the note to append. */
interface Applied {
  decision: ProposalDecision;
  message: string;
}

const summaryOf = ({ titled: _titled, ...summary }: ConversationRecord) => summary;

/**
 * Conversations with the platform assistant. A message runs the configured brain with the
 * tools bound to the conversation; confirming a proposal applies it through the same
 * repositories and services as the regular API. Work on one conversation is serialised,
 * so message order (`seq`) and proposal decisions are never interleaved.
 */
@Injectable()
export class AssistantService {
  private readonly logger = new Logger(AssistantService.name);
  private readonly queue = new KeyedQueue();
  private readonly data: AssistantDataSource;

  constructor(
    @Inject(ASSISTANT_BRAIN) private readonly brain: AssistantBrain,
    private readonly repo: AssistantRepository,
    private readonly councils: CouncilsRepository,
    private readonly sessionRecords: SessionsRepository,
    private readonly sessions: SessionsService,
  ) {
    const info = (record: SessionRecord): AssistantSessionInfo => ({
      id: record.id,
      councilId: record.councilId,
      councilName: record.councilName,
      mode: record.mode,
      prompt: record.prompt,
      status: record.status,
      live: this.sessions.isLive(record.id),
      createdAt: record.createdAt,
    });
    this.data = {
      listCouncils: () => this.councils.list(),
      getCouncil: (id) => this.councils.get(id),
      listSessions: async (limit) => (await this.sessionRecords.listRecent(limit)).map(info),
      getSession: async (id) => {
        const record = await this.sessionRecords.get(id);
        return record ? info(record) : null;
      },
    };
  }

  status(): AssistantStatus {
    return { brain: this.brain.kind, provider: this.brain.provider, model: this.brain.model };
  }

  /* ---------------------------------------------------------- conversations */

  async createConversation(title?: string): Promise<AssistantConversation> {
    const record = await this.repo.createConversation(title ?? null);
    return { ...summaryOf(record), messages: [], proposals: [] };
  }

  async listConversations(): Promise<AssistantConversationSummary[]> {
    return (await this.repo.listConversations()).map(summaryOf);
  }

  async getConversation(id: string): Promise<AssistantConversation> {
    const record = await this.requireConversation(id);
    const [messages, proposals] = await Promise.all([
      this.repo.listMessages(id),
      this.repo.listProposals(id),
    ]);
    return { ...summaryOf(record), messages, proposals };
  }

  async deleteConversation(id: string): Promise<void> {
    await this.queue.run(id, async () => {
      if (!(await this.repo.deleteConversation(id))) throw this.conversationNotFound(id);
    });
  }

  /* --------------------------------------------------------------- messages */

  /**
   * Stores the user's message, lets the brain answer (running tools, maybe proposing one
   * change), stores the reply, and returns both with any proposal created.
   */
  send(id: string, body: SendAssistantMessageBody): Promise<SendAssistantMessageResponse> {
    return this.queue.run(id, async () => {
      const conversation = await this.requireConversation(id);
      const history = await this.repo.listMessages(id);
      const userMessage = await this.repo.appendMessage(id, { role: 'user', text: body.text });
      const councils = await this.councils.list();
      const tools = createToolbox({
        data: this.data,
        proposals: { create: (draft) => this.repo.createProposal(id, draft) },
      });

      let turn: AssistantTurn;
      try {
        turn = await this.brain.run({
          history,
          text: body.text,
          context: body.context,
          councils: councils.map((c) => ({
            id: c.id,
            name: c.name,
            memberCount: c.config.agents.length,
            isPreset: c.isPreset,
          })),
          tools,
        });
      } catch (error) {
        this.logger.error(`Assistant turn failed in conversation ${id}`, error as Error);
        turn = { text: BRAIN_FAILURE, trace: [], proposal: null };
      }

      const reply = await this.repo.appendMessage(id, {
        role: 'assistant',
        text: turn.text,
        trace: turn.trace,
        proposalId: turn.proposal?.id ?? null,
      });
      await this.repo.touchConversation(id, conversation.titled ? undefined : titleFrom(body.text));
      return {
        messages: [userMessage, reply],
        proposals: turn.proposal ? [turn.proposal] : [],
      };
    });
  }

  /* -------------------------------------------------------------- proposals */

  /**
   * Applies a pending proposal. Outcomes:
   * - applied: the change is made; `result` names the council and/or session.
   * - stale (409 PROPOSAL_STALE): the council changed or disappeared since it was proposed.
   * - failed (200): it could not be applied for another reason (e.g. the council id was
   *   taken meanwhile); `result.error` says why.
   * Every outcome appends a short assistant note to the conversation.
   */
  confirm(proposalId: string): Promise<AssistantProposal> {
    return this.decide(proposalId, (proposal) => this.apply(proposal));
  }

  /** Discards a pending proposal. */
  reject(proposalId: string): Promise<AssistantProposal> {
    return this.decide(proposalId, () =>
      Promise.resolve({
        decision: { status: 'rejected', result: null },
        message: 'Okay, I discarded that change.',
      }),
    );
  }

  private async decide(
    proposalId: string,
    resolve: (proposal: AssistantProposal) => Promise<Applied>,
  ): Promise<AssistantProposal> {
    const found = await this.repo.getProposal(proposalId);
    if (!found) {
      throw ApiError.notFound('PROPOSAL_NOT_FOUND', `No proposal "${proposalId}"`);
    }
    return this.queue.run(found.conversationId, async () => {
      const proposal = await this.repo.getProposal(proposalId);
      if (!proposal) throw ApiError.notFound('PROPOSAL_NOT_FOUND', `No proposal "${proposalId}"`);
      if (proposal.status !== 'pending') throw this.alreadyDecided(proposal);

      const { decision, message } = await resolve(proposal);
      const decided = await this.repo.decideProposal(proposal.id, decision);
      if (!decided) throw this.alreadyDecided(proposal);
      await this.repo.appendMessage(proposal.conversationId, {
        role: 'assistant',
        text: message,
        proposalId: proposal.id,
      });
      await this.repo.touchConversation(proposal.conversationId);

      if (decided.status === 'stale') {
        throw new ApiError(HttpStatus.CONFLICT, 'PROPOSAL_STALE', message);
      }
      return decided;
    });
  }

  private async apply(proposal: AssistantProposal): Promise<Applied> {
    switch (proposal.kind) {
      case 'create_council': {
        const council = proposal.after;
        if (!council) return failed('This proposal has no council to create.');
        const record = await this.councils.create(council);
        if (!record) {
          return failed(
            `A council with the id "${council.id}" already exists, so I couldn't create “${council.name}”. Ask me to propose it again under another name.`,
          );
        }
        return {
          decision: { status: 'applied', result: { councilId: record.id }, councilId: record.id },
          message: `Created council “${record.name}”. It's in your councils now; ask me to start a session with it whenever you like.`,
        };
      }

      case 'edit_council':
      case 'delete_council': {
        const councilId = proposal.councilId ?? proposal.before?.id;
        const name = proposal.before?.name ?? councilId ?? 'the council';
        const record = councilId ? await this.councils.get(councilId) : null;
        if (!record) {
          return stale(
            `“${name}” no longer exists, so I didn't apply this. Ask me again if you still need it.`,
          );
        }
        if (record.isPreset) return failed(`“${record.name}” is built in and read-only.`);
        if (record.updatedAt !== proposal.baseUpdatedAt) {
          return stale(
            `“${record.name}” changed after I proposed this, so I didn't apply it. Ask me again and I'll redo it against the current version.`,
          );
        }
        // The write itself re-checks the version: an editor save landing between the read
        // above and this write must not be overwritten.
        const expectedUpdatedAt = record.updatedAt;
        const changedMeanwhile = stale(
          `“${record.name}” changed after I proposed this, so I didn't apply it. Ask me again and I'll redo it against the current version.`,
        );
        if (proposal.kind === 'delete_council') {
          const deleted = await this.councils.delete(record.id, { expectedUpdatedAt });
          if (!deleted) return changedMeanwhile;
          return {
            decision: { status: 'applied', result: { councilId: record.id } },
            message: `Deleted council “${record.name}”. Past sessions with it stay viewable and exportable.`,
          };
        }
        if (!proposal.after) return failed('This proposal has no changes to apply.');
        const updated = await this.councils.update(proposal.after, { expectedUpdatedAt });
        if (!updated) return changedMeanwhile;
        return {
          decision: { status: 'applied', result: { councilId: updated.id } },
          message: `Updated council “${updated.name}”.`,
        };
      }

      case 'start_session': {
        const session = proposal.session;
        if (!session) return failed('This proposal has no session to start.');
        try {
          const started = await this.sessions.create(session);
          return {
            decision: {
              status: 'applied',
              result: { councilId: session.councilId, sessionId: started.session.id },
            },
            message: `Started ${MODE_LABELS[session.mode]} with “${started.session.councilName}”. Open the session to watch the council deliberate.`,
          };
        } catch (error) {
          if (error instanceof ApiError) {
            const body = error.getResponse() as ApiErrorBody;
            return failed(`I couldn't start the session: ${body.message}.`);
          }
          throw error;
        }
      }
    }
  }

  private async requireConversation(id: string): Promise<ConversationRecord> {
    const record = await this.repo.getConversation(id);
    if (!record) throw this.conversationNotFound(id);
    return record;
  }

  private conversationNotFound(id: string): ApiError {
    return ApiError.notFound('CONVERSATION_NOT_FOUND', `No conversation "${id}"`);
  }

  private alreadyDecided(proposal: AssistantProposal): ApiError {
    return ApiError.conflict(
      'PROPOSAL_DECIDED',
      `This proposal was already decided (${proposal.status}).`,
    );
  }
}

function failed(error: string): Applied {
  return { decision: { status: 'failed', result: { error } }, message: error };
}

function stale(message: string): Applied {
  return { decision: { status: 'stale', result: { error: message } }, message };
}
