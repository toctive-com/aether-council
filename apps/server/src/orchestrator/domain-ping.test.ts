import { CouncilEventSchema, findPresetCouncil, indexCouncil, type Claim } from '@aether/shared';
import { describe, expect, it } from 'vitest';
import { detectDomainPings } from './domain-ping.js';

const index = indexCouncil(findPresetCouncil('strategy-council')!);
const claim = (scopeTag: string, text: string): Claim => ({
  text,
  scopeTag,
  citationsToSubAgents: [],
});

function detect(
  speakerId: string,
  claims: Claim[],
  extra: Partial<Parameters<typeof detectDomainPings>[0]> = {},
) {
  return detectDomainPings({ index, speakerId, messageId: 'm1', claims, ...extra });
}

describe('detectDomainPings', () => {
  it('raises a notable ping when a watched tag is claimed', () => {
    const pings = detect('security', [claim('sec.controls', 'Add a security review gate.')]);
    expect(pings).toEqual([
      {
        councilAgentId: 'execution',
        scopeTag: 'sec.controls',
        severity: 'notable',
        reasonInScope:
          'Security & Risk made a claim on Security controls, which I watch for impact on my lane.',
        triggeredByAgentId: 'security',
        triggeringMessageId: 'm1',
      },
    ]);
  });

  it('escalates to critical when the watched claim also hits the listener’s own signals', () => {
    const [ping] = detect('security', [
      claim('sec.controls', 'Add a review gate; it becomes a dependency before the launch date.'),
    ]);
    expect(ping).toMatchObject({
      councilAgentId: 'execution',
      severity: 'critical',
      scopeTag: 'sec.controls',
    });
    expect(ping?.reasonInScope).toBe(
      'Security & Risk made a claim on Security controls that touches my Milestones (launch date).',
    );
  });

  it('raises an info ping on own-signal hits at or above the threshold', () => {
    const pings = detect('product', [
      claim(
        'prod.user-value',
        'Users want faster checkout; p99 latency and response time hurt conversion.',
      ),
    ]);
    expect(pings).toEqual([
      expect.objectContaining({
        councilAgentId: 'architecture',
        severity: 'info',
        scopeTag: 'arch.latency',
      }),
    ]);
    expect(pings[0]?.reasonInScope).toBe(
      'Product & Scope mentioned latency, response time, p99, which falls under my Latency.',
    );
  });

  it('ignores signal hits below the threshold', () => {
    expect(detect('product', [claim('prod.user-value', 'Pages feel slow.')])).toEqual([]);
    expect(
      detect('product', [claim('prod.user-value', 'Pages feel slow.')], { signalThreshold: 1 }).map(
        (p) => p.councilAgentId,
      ),
    ).toEqual(['architecture']);
  });

  it('keeps only the strongest trigger per listener across claims', () => {
    const pings = detect('security', [
      claim('sec.access', 'Our team capacity and headcount is thin for SSO.'),
      claim('sec.controls', 'Add a review gate.'),
    ]);
    const execution = pings.filter((p) => p.councilAgentId === 'execution');
    expect(execution).toHaveLength(1);
    expect(execution[0]).toMatchObject({ severity: 'notable', scopeTag: 'sec.controls' });
  });

  it('never pings the speaker, skips suppressed listeners and honours minSeverity', () => {
    const claims = [
      claim('sec.controls', 'Add a review gate.'),
      claim('sec.data-privacy', 'Encrypt PII at rest; p99 latency and response time will rise.'),
    ];
    expect(detect('security', claims).map((p) => [p.councilAgentId, p.severity])).toEqual([
      ['architecture', 'critical'],
      ['execution', 'notable'],
    ]);
    expect(
      detect('security', claims, { suppress: new Set(['execution']) }).map((p) => p.councilAgentId),
    ).toEqual(['architecture']);
    expect(
      detect('product', [claim('prod.user-value', 'p99 latency and response time hurt.')], {
        minSeverity: 'notable',
      }),
    ).toEqual([]);
  });

  it('produces payloads that satisfy the event protocol', () => {
    const [ping] = detect('security', [
      claim('sec.controls', 'Add a review gate before the launch date.'),
    ]);
    const event = {
      seq: 2,
      sessionId: 's',
      ts: new Date(0).toISOString(),
      type: 'agent:domain_ping',
      payload: ping,
    };
    expect(CouncilEventSchema.safeParse(event).success).toBe(true);
  });

  it('throws for an unknown speaker', () => {
    expect(() => detect('legal', [])).toThrow(/unknown speaker/);
  });
});
