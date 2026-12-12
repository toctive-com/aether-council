import type { AssistantProposal } from '@aether/shared';

/**
 * The proposal the full page previews: the one the user picked, else the latest pending one
 * with a resulting council, else the latest with one (shown with its outcome). Deletions and
 * sessions have nothing to preview.
 */
export function pickPreviewProposal(
  proposals: readonly AssistantProposal[],
  selectedId: string | null,
): AssistantProposal | null {
  const previewable = proposals
    .filter((p) => p.after !== null)
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  const selected = selectedId === null ? undefined : previewable.find((p) => p.id === selectedId);
  return (
    selected ?? previewable.findLast((p) => p.status === 'pending') ?? previewable.at(-1) ?? null
  );
}
