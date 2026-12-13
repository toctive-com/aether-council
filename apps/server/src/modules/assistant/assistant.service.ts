import { HttpStatus, Inject, Injectable, Logger } from '@nestjs/common';
import type {
  AssistantConversation,
  AssistantConversationSummary,
  AssistantProposal,
  AssistantStatus,
  SendAssistantMessageBody,
  SendAssistantMessageResponse,
} from '@aether/shared';
import { canSeeCouncil, ownsCouncil } from '../../auth/access.js';
import { ApiError, type ApiErrorBody } from '../../common/api-error.js';
import { ASSISTANT_BRAINS } from '../../common/tokens.js';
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
import { CouncilsRepository, type CouncilRecord } from '../../persistence/councils-repository.js';
import { SessionsRepository, type SessionRecord } from '../../persistence/sessions-repository.js';
import { ModelCatalogService } from '../../openrouter/model-catalog.js';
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

/** The brain that answers a user: their own model access, or a fixed brain in tests. */
export interface AssistantBrainSource {
  forUser(userId: string | null): Promise<AssistantBrain>;
}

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
 *
 * Everything is per account: a user sees only their own conversations, and the tools see
 * only what that user can see through the regular API (templates plus their own councils,
 * their own sessions). Someone else's conversation or proposal answers 404.
 */
@Injectable()
export class AssistantService {
  private readonly logger = new Logger(AssistantService.name);
  private readonly queue = new KeyedQueue();

  constructor(
    @Inject(ASSISTANT_BRAINS) private readonly brains: AssistantBrainSource,
    private readonly repo: AssistantRepository,
    private readonly councils: CouncilsRepository,
    private readonly sessionRecords: SessionsRepository,
    private readonly sessions: SessionsService,
    private readonly models: ModelCatalogService,
  ) {}

  /** What the tools may read on behalf of `userId`: exactly what the regular API shows them. */
  private dataFor(userId: string): AssistantDataSource {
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
    return {
      listCouncils: () => this.councils.listVisible(userId),
      getCouncil: async (id) => {
        const record = await this.councils.get(id);
        return record && canSeeCouncil(record, userId) ? record : null;
      },
      listSessions: async (limit) =>
        (await this.sessionRecords.listRecent(userId, limit)).map(info),
      getSession: async (id) => {
        const record = await this.sessionRecords.get(id);
        // Only the user's own sessions: guest sessions are link-only, not browsable.
        return record?.ownerId === userId ? info(record) : null;
      },
      listModels: async () => (await this.models.catalog()).models,
    };
  }

  /** Which brain answers this user (guests: the offline one; the assistant needs an account). */
  async status(userId: string | null): Promise<AssistantStatus> {
    const brain = await this.brains.forUser(userId);
    return { brain: brain.kind, provider: brain.provider, model: brain.model };
  }

  /* ---------------------------------------------------------- conversations */

  async createConversation(userId: string, title?: string): Promise<AssistantConversation> {
    const record = await this.repo.createConversation(userId, title ?? null);
    return { ...summaryOf(record), messages: [], proposals: [] };
  }

  async listConversations(userId: string): Promise<AssistantConversationSummary[]> {
    return (await this.repo.listConversations(userId)).map(summaryOf);
  }

  async getConversation(userId: string, id: string): Promise<AssistantConversation> {
    const record = await this.requireConversation(userId, id);
    const [messages, proposals] = await Promise.all([
      this.repo.listMessages(id),
      this.repo.listProposals(id),
    ]);
    return { ...summaryOf(record), messages, proposals };
  }

  async deleteConversation(userId: string, id: string): Promise<void> {
    await this.queue.run(id, async () => {
      if (!(await this.repo.deleteConversation(id, userId))) throw this.conversationNotFound(id);
    });
  }

  /* --------------------------------------------------------------- messages */

  /**
   * Stores the user's message, lets the brain answer (running tools, maybe proposing one
   * change), stores the reply, and returns both with any proposal created.
   */
  send(
    userId: string,
    id: string,
    body: SendAssistantMessageBody,
  ): Promise<SendAssistantMessageResponse> {
    return this.queue.run(id, async () => {
      const conversation = await this.requireConversation(userId, id);
      const history = await this.repo.listMessages(id);
      const userMessage = await this.repo.appendMessage(id, { role: 'user', text: body.text });
      const councils = await this.councils.listVisible(userId);
      const tools = createToolbox({
        data: this.dataFor(userId),
        proposals: { create: (draft) => this.repo.createProposal(id, draft) },
      });

      let turn: AssistantTurn;
      try {
        const brain = await this.brains.forUser(userId);
        turn = await brain.run({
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
  confirm(userId: string, proposalId: string): Promise<AssistantProposal> {
    return this.decide(userId, proposalId, (proposal) => this.apply(userId, proposal));
  }

  /** Discards a pending proposal. */
  reject(userId: string, proposalId: string): Promise<AssistantProposal> {
    return this.decide(userId, proposalId, () =>
      Promise.resolve({
        decision: { status: 'rejected', result: null },
        message: 'Okay, I discarded that change.',
      }),
    );
  }

  private async decide(
    userId: string,
    proposalId: string,
    resolve: (proposal: AssistantProposal) => Promise<Applied>,
  ): Promise<AssistantProposal> {
    const found = await this.repo.getProposal(proposalId);
    // A proposal is the user's when its conversation is; anyone else's does not exist.
    if (!found || !(await this.repo.getConversation(found.conversationId, userId))) {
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

  private async apply(userId: string, proposal: AssistantProposal): Promise<Applied> {
    switch (proposal.kind) {
      case 'create_council': {
        const council = proposal.after;
        if (!council) return failed('This proposal has no council to create.');
        const record = await this.createUnderFreeId(council, userId);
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
        const found = councilId ? await this.councils.get(councilId) : null;
        const record = found && canSeeCouncil(found, userId) ? found : null;
        if (!record) {
          return stale(
            `“${name}” no longer exists, so I didn't apply this. Ask me again if you still need it.`,
          );
        }
        if (!ownsCouncil(record, userId))
          return failed(`“${record.name}” is built in and read-only.`);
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
          const started = await this.sessions.create(session, userId);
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

  /**
   * Creates the council; when its id was taken meanwhile (ids are global across accounts,
   * and the assistant only sees this user's), retries once under a free id.
   */
  private async createUnderFreeId(
    council: NonNullable<AssistantProposal['after']>,
    userId: string,
  ): Promise<CouncilRecord | null> {
    const record = await this.councils.create(council, userId);
    if (record) return record;
    const id = await this.councils.freeId(council.id);
    return this.councils.create({ ...council, id }, userId);
  }

  private async requireConversation(userId: string, id: string): Promise<ConversationRecord> {
    const record = await this.repo.getConversation(id, userId);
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
