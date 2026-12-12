import { findPresetCouncil, indexCouncil, type ExecutionPlan, type PlanStep } from '@aether/shared';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { PlanView } from './PlanView';

const council = findPresetCouncil('strategy-council')!;
const index = indexCouncil(council);
const tag = (agentId: string) => index.agent(agentId)!.scope.in[0]!.tag;

const step = (id: string, owner: string, title: string, dependsOn: string[] = []): PlanStep => ({
  id,
  ownerAgentId: owner,
  title,
  scopeTag: tag(owner),
  acceptanceCriteria: [`${title} is verified`],
  dependsOn,
  citationsToSubAgents: [],
});

const plan: ExecutionPlan = {
  goal: 'Launch SSO',
  lanes: [
    { ownerAgentId: 'architecture', steps: [step('s1', 'architecture', 'Pick an IdP')] },
    {
      ownerAgentId: 'security',
      steps: [
        step('s2', 'security', 'Threat model login', ['s1']),
        step('s3', 'security', 'Pen test', ['s2', 'gone']),
      ],
    },
  ],
  order: ['s1', 's2', 's3'],
  criticalPath: ['s1', 's2', 's3'],
  issues: [
    { kind: 'dangling_dependency', stepIds: ['s3'], message: 'Pen test depends on a missing step' },
  ],
};

describe('PlanView', () => {
  it('draws one lane per owner, every step, the edges and the issues', () => {
    render(<PlanView plan={plan} index={index} />);
    expect(screen.getAllByTestId('plan-lane').map((l) => l.dataset.owner)).toEqual([
      'architecture',
      'security',
    ]);
    expect(screen.getAllByTestId('plan-step')).toHaveLength(3);
    const edges = screen.getAllByTestId('plan-edge');
    expect(edges).toHaveLength(2);
    expect(edges.every((e) => e.dataset.critical === 'true')).toBe(true);
    expect(screen.getByTestId('plan-issue').textContent).toContain('missing step');
    expect(screen.getByText(/3 steps across 2 lanes/)).toBeTruthy();
  });

  it("shows a step's criteria and neighbours when selected", async () => {
    const user = userEvent.setup();
    render(<PlanView plan={plan} index={index} />);
    const threat = screen.getAllByTestId('plan-step').find((s) => s.dataset.stepId === 's2')!;
    await user.click(threat);
    expect(threat.getAttribute('aria-pressed')).toBe('true');
    const detail = screen.getByTestId('plan-step-detail');
    expect(detail.textContent).toContain('Threat model login is verified');
    expect(within(detail).getByText('Pick an IdP')).toBeTruthy();
    expect(within(detail).getByText('Pen test')).toBeTruthy();

    await user.click(threat);
    expect(screen.queryByTestId('plan-step-detail')).toBeNull();
  });
});
