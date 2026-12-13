import type { AssistantProposalKind, AssistantProposalStatus } from '@aether/shared';

export const PROPOSAL_KIND_LABEL: Record<AssistantProposalKind, string> = {
  create_council: 'New council',
  edit_council: 'Council change',
  delete_council: 'Council deletion',
  start_session: 'New session',
};

export const PROPOSAL_STATUS: Record<
  AssistantProposalStatus,
  { label: string; dot: string; text: string }
> = {
  pending: { label: 'Awaiting your OK', dot: 'bg-accent', text: 'text-accent' },
  applied: { label: 'Applied', dot: 'bg-success', text: 'text-success' },
  rejected: { label: 'Rejected', dot: 'bg-status-idle', text: 'text-muted' },
  stale: { label: 'Out of date', dot: 'bg-status-flagged', text: 'text-status-flagged' },
  failed: { label: 'Failed', dot: 'bg-danger', text: 'text-danger' },
};

export const STALE_EXPLANATION =
  'The council changed after this was proposed — ask again to redo it.';

const FIELD_LABEL: Record<string, string> = {
  name: 'Name',
  description: 'Description',
  roleTitle: 'Role',
  scopeSummary: 'Scope summary',
  color: 'Colour',
  shape: 'Avatar shape',
  voice: 'Voice',
  label: 'Label',
  signals: 'Signals',
  task: 'Task',
  kind: 'Kind',
  scopeTags: 'Lanes',
  model: 'Model',
  membersModel: "Members' model",
  subAgentsModel: "Sub-agents' model",
  headName: 'Head of Council name',
  headInstructions: 'Head of Council instructions',
  headModel: 'Head of Council model',
  webSearch: 'Web search',
};

/** Display name of a diff field (`roleTitle` → "Role"). */
export const fieldLabel = (field: string): string => FIELD_LABEL[field] ?? field;

/** The first “quoted” name in a summary (the server quotes council names that way). */
export function quotedName(text: string): string | null {
  return /“([^”]+)”/.exec(text)?.[1] ?? null;
}
