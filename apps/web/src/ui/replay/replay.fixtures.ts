import { findPresetCouncil, type CouncilEvent } from '@aether/shared';
import { createEventFactory, type EventFactory } from '@aether/shared/testing';

/** Test fixtures for the replay engine and its UI. */
export const started = (f: EventFactory) =>
  f.emit('session:started', {
    mode: 'debate',
    prompt: 'Should we ship?',
    council: findPresetCouncil('strategy-council')!,
    seed: 1,
    provider: { kind: 'mock' },
  });

export function sampleLog(): CouncilEvent[] {
  const f = createEventFactory();
  const out: CouncilEvent[] = [started(f)];
  out.push(f.emit('session:phase', { phase: 'round' }));
  out.push(
    f.emit('agent:speaking_start', {
      councilAgentId: 'security',
      messageId: 'm1',
      turnKind: 'position',
      isSpotlightDiscussion: false,
    }),
  );
  for (const t of ['Hold ', 'the ', 'line.'])
    out.push(f.emit('agent:token', { councilAgentId: 'security', messageId: 'm1', delta: t }));
  out.push(f.emit('agent:speaking_end', { councilAgentId: 'security', messageId: 'm1' }));
  out.push(f.emit('session:phase', { phase: 'awaiting_user' }));
  return out;
}
