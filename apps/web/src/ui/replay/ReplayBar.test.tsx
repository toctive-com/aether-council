import { act, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ReplayBar } from './ReplayBar';
import { phaseMarks, buildTimeline } from './replay';
import { sampleLog } from './replay.fixtures';
import { useReplay } from './use-replay';

const events = sampleLog();

function Harness() {
  const replay = useReplay(events);
  return (
    <>
      <ReplayBar replay={replay} marks={phaseMarks(events, buildTimeline(events))} />
      <output data-testid="phase">{replay.view?.phase}</output>
      <output data-testid="text">
        {replay.view?.transcript.map((m) => ('text' in m ? m.text : '')).join('|')}
      </output>
    </>
  );
}

const bar = () => screen.getByTestId('replay-bar');
const count = () => Number(bar().dataset.count);

describe('ReplayBar with useReplay', () => {
  it('starts on the session:started event, paused', () => {
    render(<Harness />);
    expect(count()).toBe(1);
    expect(bar().dataset.total).toBe(String(events.length));
    expect(bar().dataset.playing).toBe('false');
    expect(screen.getByRole('button', { name: 'Play' })).toBeTruthy();
    expect(screen.getByText(`Event 1 of ${events.length}`)).toBeTruthy();
  });

  it('steps beat by beat, skipping individual tokens', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    const next = screen.getByRole<HTMLButtonElement>('button', { name: 'Next beat' });
    await user.click(next); // round phase
    expect(screen.getByTestId('phase').textContent).toBe('round');
    await user.click(next); // speaking_start
    await user.click(next); // tokens skipped → speaking_end
    expect(events[count() - 1]!.type).toBe('agent:speaking_end');
    await user.click(screen.getByRole('button', { name: 'Previous beat' }));
    expect(events[count() - 1]!.type).toBe('agent:speaking_start');
  });

  it('jumps to the end, disabling forward controls, and restarts', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    await user.click(screen.getByRole('button', { name: 'Jump to the end' }));
    expect(count()).toBe(events.length);
    expect(screen.getByTestId('phase').textContent).toBe('awaiting_user');
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Next beat' }).disabled).toBe(
      true,
    );
    expect(screen.getByRole('button', { name: 'Replay' })).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Back to the start' }));
    expect(count()).toBe(1);
  });

  it('marks the chosen speed as pressed', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    const group = screen.getByRole('group', { name: 'Replay speed' });
    expect(group.querySelector('[aria-pressed="true"]')?.textContent).toBe('1x');
    await user.click(screen.getByRole('button', { name: '16x' }));
    expect(group.querySelector('[aria-pressed="true"]')?.textContent).toBe('16x');
  });

  it('seeks with the scrubber', () => {
    render(<Harness />);
    const scrub = screen.getByRole<HTMLInputElement>('slider', { name: 'Replay position' });
    fireEvent.change(scrub, { target: { value: scrub.max } });
    expect(count()).toBe(events.length);
  });

  it('follows a longer log handed over for the same replay', () => {
    const short = events.slice(0, 3);
    function Probe({ log }: { log: typeof events }) {
      const replay = useReplay(log);
      return <ReplayBar replay={replay} marks={[]} />;
    }
    const { rerender } = render(<Probe log={short} />);
    fireEvent.click(screen.getByRole('button', { name: 'Jump to the end' }));
    expect(count()).toBe(3);
    rerender(<Probe log={events} />);
    expect(bar().dataset.total).toBe(String(events.length));
    fireEvent.click(screen.getByRole('button', { name: 'Jump to the end' }));
    expect(count()).toBe(events.length);
  });

  describe('playback', () => {
    let now = 0;
    let frames: FrameRequestCallback[] = [];
    beforeEach(() => {
      now = 0;
      frames = [];
      vi.spyOn(performance, 'now').mockImplementation(() => now);
      vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => frames.push(cb));
      vi.stubGlobal('cancelAnimationFrame', () => {});
    });
    afterEach(() => {
      vi.unstubAllGlobals();
      vi.restoreAllMocks();
    });
    const advance = (ms: number) =>
      act(() => {
        now += ms;
        const due = frames;
        frames = [];
        due.forEach((cb) => cb(now));
      });

    it('plays in scaled time and stops by itself at the end', async () => {
      const user = userEvent.setup();
      render(<Harness />);
      await user.click(screen.getByRole('button', { name: '2x' }));
      await user.click(screen.getByRole('button', { name: 'Play' }));
      expect(bar().dataset.playing).toBe('true');
      advance(100); // 200ms of replay time = two more events at 100ms spacing
      expect(count()).toBe(3);
      for (let i = 0; i < 20; i += 1) advance(100);
      expect(count()).toBe(events.length);
      expect(bar().dataset.playing).toBe('false');
      expect(screen.getByTestId('text').textContent).toContain('Hold the line.');
    });
  });
});
