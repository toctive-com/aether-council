import { buildAgentMessagePayload, findPresetCouncil, reduceEvents } from '@aether/shared';
import { createEventFactory } from '@aether/shared/testing';
import { beforeEach, describe, expect, it } from 'vitest';
import { useSessionStore } from './session-store';

const council = findPresetCouncil('strategy-council')!;

beforeEach(() =>
  useSessionStore.setState({
    sessionId: null,
    view: null,
    selectedAgentId: null,
    transcriptTab: 'all',
  }),
);

describe('session store', () => {
  it('hydrates from a snapshot and folds later events through the shared reducer', () => {
    const f = createEventFactory('s1');
    const head = [
      f.emit('session:started', {
        mode: 'debate',
        prompt: 'p',
        council,
        seed: 1,
        provider: { kind: 'mock' },
      }),
    ];
    useSessionStore.getState().hydrate('s1', reduceEvents(head));
    useSessionStore.getState().applyEvents([
      f.emit('agent:speaking_start', {
        councilAgentId: 'product',
        messageId: 'm1',
        turnKind: 'position',
        isSpotlightDiscussion: false,
      }),
      f.emit(
        'agent:message',
        buildAgentMessagePayload('product', 'm1', [
          { text: 'Hi.', scopeTag: 'prod.user-value', citationsToSubAgents: [] },
        ]),
      ),
    ]);
    const view = useSessionStore.getState().view!;
    expect(view.lastSeq).toBe(3);
    expect(view.activeSpeaker).toEqual({ agentId: 'product', messageId: 'm1' });
  });

  it('ignores late events from another session', () => {
    const f = createEventFactory('s1');
    const other = createEventFactory('s2');
    useSessionStore.getState().hydrate(
      's1',
      reduceEvents([
        f.emit('session:started', {
          mode: 'goal',
          prompt: 'p',
          council,
          seed: 1,
          provider: { kind: 'mock' },
        }),
      ]),
    );
    const before = useSessionStore.getState().view;
    other.skip(5);
    useSessionStore.getState().applyEvents([other.emit('session:phase', { phase: 'round' })]);
    expect(useSessionStore.getState().view).toBe(before);
  });

  it('switches the transcript to an agent when it is selected, and back when cleared', () => {
    const { selectAgent, setTranscriptTab } = useSessionStore.getState();
    selectAgent('security');
    expect(useSessionStore.getState()).toMatchObject({
      selectedAgentId: 'security',
      transcriptTab: 'agent',
    });
    selectAgent(null);
    expect(useSessionStore.getState()).toMatchObject({
      selectedAgentId: null,
      transcriptTab: 'all',
    });
    setTranscriptTab('plan');
    selectAgent(null);
    expect(useSessionStore.getState().transcriptTab).toBe('plan');
  });
});
