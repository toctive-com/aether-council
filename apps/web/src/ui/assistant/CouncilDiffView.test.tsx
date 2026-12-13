import { diffCouncils, type CouncilConfig } from '@aether/shared';
import { render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { compliance, editedStrategy, strategy } from './assistant.fixtures';
import { CouncilDiffView } from './CouncilDiffView';

function renderDiff(before: CouncilConfig, after: CouncilConfig) {
  render(<CouncilDiffView diff={diffCouncils(before, after)} after={after} />);
  return screen.getByTestId('council-diff');
}

const section = (diff: HTMLElement, title: string) => {
  const heading = within(diff).getByRole('heading', { name: new RegExp(title) });
  return heading.parentElement as HTMLElement;
};

/** Text as a screen reader gets it: decorative marks dropped, whitespace collapsed. */
function spoken(el: HTMLElement): string {
  const copy = el.cloneNode(true) as HTMLElement;
  copy.querySelectorAll('[aria-hidden="true"]').forEach((n) => n.remove());
  return (copy.textContent ?? '').replace(/\s+/g, ' ');
}

describe('CouncilDiffView', () => {
  it('groups added, removed and changed members with spelled-out marks', () => {
    const after = editedStrategy();
    const diff = renderDiff(strategy, after);
    const removed = strategy.agents.at(-1)!;
    const changed = strategy.agents[0]!;

    const added = section(diff, 'Added members');
    expect(added.querySelector('[data-change="added"]')?.textContent).toContain(
      `Added: ${compliance.name}${compliance.roleTitle}`,
    );
    expect(added.textContent).toContain(
      `Sub-agents: ${compliance.subAgents.map((s) => s.name).join(', ')}`,
    );

    expect(section(diff, 'Removed members').textContent).toContain(`Removed: ${removed.name}`);

    const changes = section(diff, 'Changed members');
    expect(changes.textContent).toContain(changed.name);
    expect(spoken(changes)).toContain(
      `Changed: Role: ${changed.roleTitle} becomes Chief Architect`,
    );
    expect(changes.textContent).toContain(`Removed: Sub-agent ${changed.subAgents.at(-1)!.name}`);
  });

  it('shows council field changes as before → after', () => {
    const diff = renderDiff(strategy, { ...strategy, name: 'Strategy Board' });
    expect(spoken(section(diff, 'Council'))).toContain(
      'Changed: Name: Strategy Council becomes Strategy Board',
    );
    expect(within(diff).queryByRole('heading', { name: /members/ })).toBeNull();
  });

  it('shows model changes, with an unset model as inherited', () => {
    const [first, ...rest] = strategy.agents;
    const after: CouncilConfig = {
      ...strategy,
      models: { member: 'anthropic/claude-haiku-5.5' },
      agents: [{ ...first!, model: 'google/gemini-3.8-flash' }, ...rest],
    };
    const diff = renderDiff(strategy, after);
    expect(spoken(section(diff, 'Council'))).toContain(
      "Changed: Members' model: (inherited) becomes anthropic/claude-haiku-5.5",
    );
    expect(spoken(diff)).toContain('Model: (inherited) becomes google/gemini-3.8-flash');
  });

  it("shows the Head of Council's settings, with the default name when unset", () => {
    const named = { ...strategy, head: { name: 'Chief of Staff', model: 'vendor/head' } };
    const diff = renderDiff(named, { ...strategy, head: { instructions: 'Decide.' } });
    const council = spoken(section(diff, 'Council'));
    expect(council).toContain(
      'Changed: Head of Council name: Chief of Staff becomes (Head of Council)',
    );
    expect(council).toContain('Changed: Head of Council instructions: (none) becomes Decide.');
    expect(council).toContain('Changed: Head of Council model: vendor/head becomes (inherited)');
  });

  it('says so when nothing changes', () => {
    expect(renderDiff(strategy, strategy).textContent).toBe('No changes.');
  });

  it('lists lane, deferral and watch changes inside a member', () => {
    const [first, second] = strategy.agents;
    const lane = { tag: 'arch.new', label: 'New lane', signals: ['x'] };
    const changedFirst = {
      ...first!,
      scope: {
        ...first!.scope,
        in: [...first!.scope.in, lane],
        out: [...first!.scope.out, { topic: 'pricing', deferTo: second!.id }],
      },
      watches: [...first!.watches, second!.scope.in[0]!.tag],
    };
    const after = { ...strategy, agents: [changedFirst, ...strategy.agents.slice(1)] };
    const text = section(renderDiff(strategy, after), 'Changed members').textContent;
    expect(text).toContain('Added: Lane New lane');
    expect(text).toContain(`Added: Defers “pricing” to ${second!.name}`);
    expect(text).toContain(`Added: Watches ${second!.scope.in[0]!.label}`);
  });
});
