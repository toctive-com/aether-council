import { useEffect } from 'react';
import { getSession } from '../net/api';
import { openSessionStream, type SessionStream } from '../net/session-stream';
import { useSessionStore } from './session-store';

/**
 * Keeps the store in sync with a session: opens the stream after the snapshot's last seq,
 * and if the reducer reports a sequence gap, refetches the snapshot and reconnects from it.
 * Call after `hydrate()` for the same session id.
 */
export function useSessionConnection(sessionId: string): void {
  useEffect(() => {
    const store = useSessionStore.getState;
    let stream: SessionStream | null = null;
    let disposed = false;

    const connect = () => {
      stream?.close();
      stream = openSessionStream({
        sessionId,
        afterSeq: store().view?.lastSeq ?? 0,
        onEvents: (events) => {
          store().applyEvents(events);
          if (store().view?.seqGap) void resync();
        },
        onStatus: (status, error) => {
          if (!disposed) store().setConnection(status, error ?? null);
        },
      });
    };

    const resync = async () => {
      stream?.close();
      store().setConnection('reconnecting');
      try {
        const detail = await getSession(sessionId);
        if (disposed) return;
        const { selectedAgentId, transcriptTab } = store();
        store().hydrate(sessionId, detail.view);
        if (selectedAgentId) store().selectAgent(selectedAgentId);
        store().setTranscriptTab(transcriptTab);
        connect();
      } catch {
        if (!disposed)
          store().setConnection('error', 'Could not resynchronise with the council server.');
      }
    };

    connect();
    return () => {
      disposed = true;
      stream?.close();
    };
  }, [sessionId]);
}
