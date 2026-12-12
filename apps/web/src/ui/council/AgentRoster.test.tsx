import { CouncilConfigSchema, findPresetCouncil, type CouncilConfig } from '@aether/shared';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { AgentRoster } from './AgentRoster';

function councilOf(n: number): CouncilConfig {
  const base = findPresetCouncil('strategy-council')!.agents[0]!;
  return CouncilConfigSchema.parse({
    schemaVersion: 1,
    id: 'big',
    name: 'Big',
    description: 'd',
    agents: Array.from({ length: n }, (_, i) => ({
      ...base,
      id: `m-${i}`,
      name: i === 7 ? 'Pricing Strategist' : `Member ${i}`,
      scope: {
        summary: 's',
        in: [{ tag: `m${i}.main`, label: 'Main', signals: ['main'] }],
        out: [],
      },
      watches: [],
      subAgents: [0, 1].map((k) => ({
        id: `m${i}-s${k}`,
        name: 'S',
        task: 't',
        kind: 'check' as const,
        scopeTags: [`m${i}.main`],
      })),
    })),
  });
}

describe('AgentRoster', () => {
  it('lists every member with live status for assistive tech, and toggles selection', async () => {
    const onSelect = vi.fn();
    const council = findPresetCouncil('strategy-council')!;
    const { rerender } = render(
      <AgentRoster
        council={council}
        statuses={{ security: 'speaking', product: 'flagged' }}
        selectedAgentId={null}
        onSelect={onSelect}
      />,
    );
    expect(screen.getAllByRole('button')).toHaveLength(6);
    expect(screen.getByRole('button', { name: /^Security & Risk.*Speaking$/ })).toBeTruthy();
    expect(screen.getByText('✋ 1 raised')).toBeTruthy();

    await userEvent.click(screen.getByRole('button', { name: /Economics/ }));
    expect(onSelect).toHaveBeenLastCalledWith('economics');
    rerender(<AgentRoster council={council} selectedAgentId="economics" onSelect={onSelect} />);
    await userEvent.click(screen.getByRole('button', { name: /Economics/ }));
    expect(onSelect).toHaveBeenLastCalledWith(null);
  });

  it('offers a filter for large councils', async () => {
    render(<AgentRoster council={councilOf(64)} selectedAgentId={null} onSelect={vi.fn()} />);
    const list = screen.getByRole('list');
    expect(within(list).getAllByRole('button')).toHaveLength(64);
    await userEvent.type(screen.getByRole('searchbox', { name: 'Find a member' }), 'pricing');
    expect(
      within(list)
        .getAllByRole('button')
        .map((b) => b.textContent),
    ).toEqual(['Pricing Strategist']);
    await userEvent.clear(screen.getByRole('searchbox'));
    await userEvent.type(screen.getByRole('searchbox'), 'zzz');
    expect(screen.getByText('No member matches “zzz”.')).toBeTruthy();
  });

  it('omits the filter for small councils', () => {
    render(<AgentRoster council={councilOf(10)} selectedAgentId={null} onSelect={vi.fn()} />);
    expect(screen.queryByRole('searchbox')).toBeNull();
  });
});
