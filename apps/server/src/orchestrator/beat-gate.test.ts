import { describe, expect, it } from 'vitest';
import { BeatGate, type Pacing } from './beat-gate.js';
import { createInstantClock, type Clock } from './clock.js';

/** Clock that records requested sleeps and resolves them immediately. */
function recordingClock(): Clock & { sleeps: number[] } {
  const base = createInstantClock();
  const sleeps: number[] = [];
  return {
    now: () => base.now(),
    sleeps,
    sleep: (ms, signal) => (sleeps.push(ms), base.sleep(ms, signal)),
  };
}

const flush = () => new Promise((r) => setImmediate(r));

describe('BeatGate', () => {
  it('passes beats immediately while running and scales delays by speed', async () => {
    const clock = recordingClock();
    const gate = new BeatGate(clock, { speed: 2 });
    await gate.beat();
    await gate.delay(100);
    expect(clock.sleeps).toEqual([50]);
  });

  it('clamps speed to the protocol range and reports changes once', () => {
    const changes: Pacing[] = [];
    const gate = new BeatGate(createInstantClock(), {}, (p) => changes.push(p));
    gate.setSpeed(10);
    gate.setSpeed(10);
    gate.setSpeed(0.01);
    expect(changes).toEqual([
      { speed: 4, paused: false },
      { speed: 0.25, paused: false },
    ]);
    expect(() => gate.setSpeed(Number.NaN)).toThrow(RangeError);
  });

  it('holds beats while paused until resumed', async () => {
    const gate = new BeatGate(createInstantClock(), { paused: true });
    let passed = false;
    const beat = gate.beat().then(() => (passed = true));
    await flush();
    expect(passed).toBe(false);
    gate.resume();
    await beat;
    expect(passed).toBe(true);
  });

  it('releases exactly one beat per step, even with several waiters', async () => {
    const gate = new BeatGate(createInstantClock(), { paused: true });
    const passed: number[] = [];
    const beats = [1, 2, 3].map((n) => gate.beat().then(() => passed.push(n)));
    gate.step();
    await flush();
    expect(passed).toHaveLength(1);
    gate.step();
    await flush();
    expect(passed).toHaveLength(2);
    gate.resume();
    await Promise.all(beats);
    expect(passed).toHaveLength(3);
  });

  it('runs delays inside a stepped beat, and pauses again at the next beat', async () => {
    const gate = new BeatGate(createInstantClock(), { paused: true });
    gate.step();
    await gate.beat();
    await gate.delay(10); // inside the stepped beat: does not block
    await gate.whenRunnable();
    let next = false;
    const nextBeat = gate.beat().then(() => (next = true));
    await flush();
    expect(next).toBe(false);
    gate.resume();
    await nextBeat;
  });

  it('blocks engine work while paused', async () => {
    const gate = new BeatGate(createInstantClock());
    gate.pause();
    let ran = false;
    const work = gate.whenRunnable().then(() => (ran = true));
    await flush();
    expect(ran).toBe(false);
    gate.resume();
    await work;
    expect(ran).toBe(true);
  });

  it('rejects waits when aborted', async () => {
    const gate = new BeatGate(createInstantClock(), { paused: true });
    const controller = new AbortController();
    const beat = gate.beat(controller.signal);
    controller.abort(new Error('closed'));
    await expect(beat).rejects.toThrow('closed');
    await expect(gate.delay(5, controller.signal)).rejects.toThrow('closed');
  });

  it('ignores step while running and reports pause/resume transitions', () => {
    const changes: Pacing[] = [];
    const gate = new BeatGate(createInstantClock(), {}, (p) => changes.push(p));
    gate.step();
    gate.pause();
    gate.pause();
    gate.resume();
    expect(changes).toEqual([
      { speed: 1, paused: true },
      { speed: 1, paused: false },
    ]);
  });
});
