import { applyEvent, type AgentId, type CouncilEvent, type SessionView } from '@aether/shared';
import { create } from 'zustand';

export type ConnectionState = 'idle' | 'connecting' | 'live' | 'reconnecting' | 'ended' | 'error';
export type TranscriptTab = 'all' | 'agent' | 'plan';

export interface SessionStoreState {
  sessionId: string | null;
  view: SessionView | null;
  connection: ConnectionState;
  connectionError: string | null;
  selectedAgentId: AgentId | null;
  transcriptTab: TranscriptTab;

  /** Resets the store for a session, starting from a server snapshot (or nothing). */
  hydrate: (sessionId: string, view: SessionView | null) => void;
  /** Folds a batch of protocol events through the shared reducer. */
  applyEvents: (events: readonly CouncilEvent[]) => void;
  setConnection: (state: ConnectionState, error?: string | null) => void;
  /** Selecting an agent also switches the transcript to that agent; null returns to All. */
  selectAgent: (agentId: AgentId | null) => void;
  setTranscriptTab: (tab: TranscriptTab) => void;
}

const initial = {
  sessionId: null,
  view: null,
  connection: 'idle' as ConnectionState,
  connectionError: null,
  selectedAgentId: null,
  transcriptTab: 'all' as TranscriptTab,
};

export const useSessionStore = create<SessionStoreState>()((set) => ({
  ...initial,

  hydrate: (sessionId, view) => set({ ...initial, sessionId, view }),

  applyEvents: (events) =>
    set((state) => {
      let view = state.view;
      for (const event of events) {
        if (event.sessionId !== state.sessionId) continue; // a late event from a previous session
        view = applyEvent(view, event);
      }
      return view === state.view ? {} : { view };
    }),

  setConnection: (connection, error = null) => set({ connection, connectionError: error }),

  selectAgent: (agentId) =>
    set((state) => ({
      selectedAgentId: agentId,
      transcriptTab:
        agentId === null
          ? state.transcriptTab === 'agent'
            ? 'all'
            : state.transcriptTab
          : 'agent',
    })),

  setTranscriptTab: (tab) => set({ transcriptTab: tab }),
}));
