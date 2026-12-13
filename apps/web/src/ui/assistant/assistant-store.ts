import type {
  AssistantConversation,
  AssistantConversationSummary,
  AssistantPageContext,
  AssistantProposal,
  AssistantStatus,
  SendAssistantMessageResponse,
} from '@aether/shared';
import { create } from 'zustand';
import { ApiRequestError, assistantApi } from '../../net/api';

/** localStorage key of the active conversation, shared by the side panel and the page. */
export const CONVERSATION_STORAGE_KEY = 'aether:assistant-conversation';

/** The message being sent, or the last one that failed to send (kept for a retry). */
export interface PendingMessage {
  text: string;
  context: AssistantPageContext;
  failed: boolean;
}

/** What failed, so the error banner can offer the matching retry. */
export type AssistantErrorAction = 'load' | 'send' | 'confirm' | 'reject' | 'list' | 'delete';

export interface AssistantError {
  action: AssistantErrorAction;
  message: string;
  /** The proposal or conversation the failed action was about. */
  targetId: string | null;
}

export interface AssistantState {
  /** The side panel is open (it is never rendered on the full assistant page). */
  open: boolean;
  /** `init` ran: the stored conversation id was read and loading started. */
  initialized: boolean;
  conversationId: string | null;
  /** The active conversation, once loaded; null for a fresh, not yet created one. */
  conversation: AssistantConversation | null;
  /** Conversation summaries for the full page's list; null until first loaded. */
  conversations: AssistantConversationSummary[] | null;
  /** Which brain answers; null until known (or if the status call failed). */
  status: AssistantStatus | null;
  loading: boolean;
  sending: boolean;
  pending: PendingMessage | null;
  /** The proposal being confirmed or rejected. */
  decidingId: string | null;
  error: AssistantError | null;
  /** Proposal the full page previews, when the user picked one. */
  previewProposalId: string | null;
  /** Last page outside the full assistant page, where "Open in panel" returns to. */
  returnPath: string | null;
  /** The unsent text in the composer, kept across the panel and the page. */
  draft: string;

  setOpen: (open: boolean) => void;
  toggle: () => void;
  setReturnPath: (path: string) => void;
  setPreview: (proposalId: string | null) => void;
  setDraft: (draft: string) => void;
  /** Reads the stored conversation id and loads it and the brain status. Runs once. */
  init: () => Promise<void>;
  /** Reloads the active conversation (a 404 starts a fresh one). */
  reload: () => Promise<void>;
  /** Sends a message, creating the conversation first when there is none. */
  send: (text: string, context: AssistantPageContext) => Promise<boolean>;
  retrySend: () => Promise<boolean>;
  discardPending: () => void;
  /** Starts a fresh conversation; it is created on the server with its first message. */
  newConversation: () => void;
  selectConversation: (id: string) => Promise<void>;
  loadConversations: () => Promise<void>;
  deleteConversation: (id: string) => Promise<boolean>;
  /** Applies a proposal; resolves to it in its decided state, or null if that failed. */
  confirm: (proposalId: string) => Promise<AssistantProposal | null>;
  reject: (proposalId: string) => Promise<AssistantProposal | null>;
  /** Runs the action that failed again. */
  retry: () => Promise<void>;
  dismissError: () => void;
  /** Asks again which brain answers (after the user's OpenRouter key changes). */
  refreshStatus: () => Promise<void>;
  /** Forgets everything, including the stored conversation id (signing in or out). */
  reset: () => void;
}

function readStoredId(): string | null {
  try {
    return localStorage.getItem(CONVERSATION_STORAGE_KEY);
  } catch {
    return null;
  }
}

function storeId(id: string | null): void {
  try {
    if (id === null) localStorage.removeItem(CONVERSATION_STORAGE_KEY);
    else localStorage.setItem(CONVERSATION_STORAGE_KEY, id);
  } catch {
    // storage unavailable (private mode): the conversation lasts for this page only
  }
}

const isNotFound = (error: unknown) => error instanceof ApiRequestError && error.status === 404;

function messageOf(error: unknown, fallback: string): string {
  if (error instanceof ApiRequestError) return error.message;
  return fallback;
}

/** Adds a turn's messages and proposals to the conversation (proposals replace by id). */
export function mergeTurn(
  conversation: AssistantConversation,
  turn: SendAssistantMessageResponse,
): AssistantConversation {
  const seqs = new Set(conversation.messages.map((m) => m.seq));
  const messages = [...conversation.messages, ...turn.messages.filter((m) => !seqs.has(m.seq))];
  const updated = new Map(turn.proposals.map((p) => [p.id, p]));
  const proposals = [
    ...conversation.proposals.map((p) => updated.get(p.id) ?? p),
    ...turn.proposals.filter((p) => !conversation.proposals.some((q) => q.id === p.id)),
  ];
  const last = turn.messages.at(-1);
  return {
    ...conversation,
    messages,
    proposals,
    updatedAt: last?.createdAt ?? conversation.updatedAt,
  };
}

const initialState = {
  open: false,
  initialized: false,
  conversationId: null,
  conversation: null,
  conversations: null,
  status: null,
  loading: false,
  sending: false,
  pending: null,
  decidingId: null,
  error: null,
  previewProposalId: null,
  returnPath: null,
  draft: '',
} satisfies Partial<AssistantState>;

/**
 * The assistant's client state, shared by the side panel and the full page so both show
 * the same conversation. Async actions guard against the user switching conversations
 * while a request is in flight: a late answer for another conversation is dropped.
 */
export const useAssistantStore = create<AssistantState>()((set, get) => {
  const activate = (conversation: AssistantConversation) => {
    storeId(conversation.id);
    set({ conversationId: conversation.id, conversation });
  };

  const forget = () => {
    storeId(null);
    set({ conversationId: null, conversation: null, previewProposalId: null });
  };

  /** Loads the active conversation; a missing one starts fresh. Throws other errors. */
  const load = async () => {
    const id = get().conversationId;
    if (id === null) return;
    try {
      const conversation = await assistantApi.getConversation(id);
      if (get().conversationId === id) set({ conversation });
    } catch (error) {
      if (!isNotFound(error)) throw error;
      if (get().conversationId === id) forget();
    }
  };

  const refreshList = async () => {
    if (get().conversations === null) return;
    try {
      set({ conversations: await assistantApi.listConversations() });
    } catch {
      // the list is secondary; the next explicit load reports errors
    }
  };

  const refreshStatus = () =>
    assistantApi.status().then(
      (status) => set({ status }),
      () => undefined, // the badge is optional; messages still work or report errors
    );

  const reload = async () => {
    if (get().conversationId === null) return;
    set({ loading: true, error: get().error?.action === 'load' ? null : get().error });
    try {
      await load();
    } catch (error) {
      set({
        error: {
          action: 'load',
          message: messageOf(error, 'The conversation could not be loaded.'),
          targetId: get().conversationId,
        },
      });
    } finally {
      set({ loading: false });
    }
  };

  const send = async (text: string, context: AssistantPageContext): Promise<boolean> => {
    const body = text.trim();
    if (body === '' || get().sending) return false;
    set({ sending: true, pending: { text: body, context, failed: false }, error: null });
    let id = get().conversationId;
    try {
      let created = false;
      if (id === null) {
        const conversation = await assistantApi.createConversation();
        activate(conversation);
        id = conversation.id;
        created = true;
      }
      let turn: SendAssistantMessageResponse;
      try {
        turn = await assistantApi.sendMessage(id, { text: body, context });
      } catch (error) {
        // Deleted meanwhile (e.g. from another tab): continue in a fresh conversation.
        if (!isNotFound(error) || created) throw error;
        const conversation = await assistantApi.createConversation();
        if (get().conversationId !== id) return false;
        activate(conversation);
        id = conversation.id;
        turn = await assistantApi.sendMessage(id, { text: body, context });
      }
      const current = get();
      if (current.conversationId !== id) return false;
      if (current.conversation) {
        set({ conversation: mergeTurn(current.conversation, turn), pending: null });
      } else {
        set({ pending: null });
        await load();
      }
      void refreshList();
      return true;
    } catch (error) {
      if (get().conversationId === id) {
        set({
          pending: { text: body, context, failed: true },
          error: {
            action: 'send',
            message: messageOf(error, 'Your message could not be sent.'),
            targetId: null,
          },
        });
      }
      return false;
    } finally {
      set({ sending: false });
    }
  };

  const decide = async (
    proposalId: string,
    action: 'confirm' | 'reject',
  ): Promise<AssistantProposal | null> => {
    if (get().decidingId !== null) return null;
    set({ decidingId: proposalId, error: null });
    try {
      const proposal =
        action === 'confirm'
          ? await assistantApi.confirmProposal(proposalId)
          : await assistantApi.rejectProposal(proposalId);
      await load().catch(() => undefined);
      void refreshList();
      return proposal;
    } catch (error) {
      // Stale, already decided or gone: the server stored the outcome and a note; show it.
      if (error instanceof ApiRequestError && (error.status === 409 || error.status === 404)) {
        await load().catch(() => undefined);
        return null;
      }
      set({
        error: {
          action,
          message: messageOf(
            error,
            action === 'confirm' ? 'The change could not be applied.' : 'It could not be rejected.',
          ),
          targetId: proposalId,
        },
      });
      return null;
    } finally {
      set({ decidingId: null });
    }
  };

  const loadConversations = async () => {
    try {
      const conversations = await assistantApi.listConversations();
      set({ conversations, error: get().error?.action === 'list' ? null : get().error });
    } catch (error) {
      set({
        error: {
          action: 'list',
          message: messageOf(error, 'Your conversations could not be loaded.'),
          targetId: null,
        },
      });
    }
  };

  const deleteConversation = async (id: string): Promise<boolean> => {
    try {
      await assistantApi.deleteConversation(id);
    } catch (error) {
      if (!isNotFound(error)) {
        set({
          error: {
            action: 'delete',
            message: messageOf(error, 'The conversation could not be deleted.'),
            targetId: id,
          },
        });
        return false;
      }
    }
    set((state) => ({
      conversations: state.conversations?.filter((c) => c.id !== id) ?? null,
      error: state.error?.action === 'delete' ? null : state.error,
    }));
    if (get().conversationId === id) {
      forget();
      set({ pending: null });
    }
    return true;
  };

  return {
    ...initialState,

    setOpen: (open) => set({ open }),
    toggle: () => set((state) => ({ open: !state.open })),
    setReturnPath: (returnPath) => set({ returnPath }),
    setPreview: (previewProposalId) => set({ previewProposalId }),
    setDraft: (draft) => set({ draft }),

    init: async () => {
      if (get().initialized) return;
      set({ initialized: true, conversationId: get().conversationId ?? readStoredId() });
      await Promise.all([refreshStatus(), reload()]);
    },

    refreshStatus,

    reload,
    send,

    retrySend: async () => {
      const pending = get().pending;
      if (!pending?.failed) return false;
      return send(pending.text, pending.context);
    },

    discardPending: () =>
      set((state) => ({
        pending: state.sending ? state.pending : null,
        error: state.error?.action === 'send' ? null : state.error,
      })),

    newConversation: () => {
      forget();
      set({ pending: null, error: null });
    },

    selectConversation: async (id) => {
      if (id === get().conversationId && get().conversation !== null) return;
      storeId(id);
      set({
        conversationId: id,
        conversation: null,
        pending: null,
        error: null,
        previewProposalId: null,
      });
      await reload();
    },

    loadConversations,
    deleteConversation,
    confirm: (proposalId) => decide(proposalId, 'confirm'),
    reject: (proposalId) => decide(proposalId, 'reject'),

    retry: async () => {
      const error = get().error;
      if (!error) return;
      switch (error.action) {
        case 'load':
          await reload();
          return;
        case 'send':
          await get().retrySend();
          return;
        case 'confirm':
        case 'reject':
          if (error.targetId !== null) await decide(error.targetId, error.action);
          return;
        case 'list':
          await loadConversations();
          return;
        case 'delete':
          if (error.targetId !== null) await deleteConversation(error.targetId);
          return;
      }
    },

    dismissError: () =>
      set((state) => ({
        error: null,
        pending: state.pending?.failed ? null : state.pending,
      })),

    reset: () => {
      storeId(null);
      set({ ...initialState });
    },
  };
});

/** Restores the initial state; for tests. */
export function resetAssistantStore(): void {
  useAssistantStore.setState({ ...initialState });
}
