import { createFileRoute, useRouter } from '@tanstack/react-router';
import { useEffect, useMemo } from 'react';
import { useCurrentUser } from '../auth/auth';
import { AssistantIcon } from '../ui/assistant/AssistantIcon';
import { AssistantSignIn } from '../ui/assistant/AssistantSignIn';
import { useAssistantStore } from '../ui/assistant/assistant-store';
import { BrainBadge } from '../ui/assistant/BrainBadge';
import { ConversationList } from '../ui/assistant/ConversationList';
import { ConversationView } from '../ui/assistant/ConversationView';
import { pickPreviewProposal } from '../ui/assistant/preview';
import { ProposalPreview } from '../ui/assistant/ProposalPreview';
import { AppHeader } from '../ui/header/AppHeader';
import { ServerStatus } from '../ui/header/ServerStatus';

export const Route = createFileRoute('/assistant')({
  head: () => ({ meta: [{ title: 'Assistant · AetherCouncil' }] }),
  component: AssistantPage,
});

/**
 * The assistant at full size: conversations on the left, the conversation in the middle
 * (the same one the side panel shows), and a live preview of the council being proposed.
 */
function AssistantPage() {
  const router = useRouter();
  const init = useAssistantStore((s) => s.init);
  const loadConversations = useAssistantStore((s) => s.loadConversations);
  const conversations = useAssistantStore((s) => s.conversations);
  const conversationId = useAssistantStore((s) => s.conversationId);
  const conversation = useAssistantStore((s) => s.conversation);
  const pending = useAssistantStore((s) => s.pending);
  const sending = useAssistantStore((s) => s.sending);
  const status = useAssistantStore((s) => s.status);
  const previewProposalId = useAssistantStore((s) => s.previewProposalId);
  const returnPath = useAssistantStore((s) => s.returnPath);
  const setPreview = useAssistantStore((s) => s.setPreview);
  const setOpen = useAssistantStore((s) => s.setOpen);
  const selectConversation = useAssistantStore((s) => s.selectConversation);
  const newConversation = useAssistantStore((s) => s.newConversation);
  const deleteConversation = useAssistantStore((s) => s.deleteConversation);

  const signedIn = useCurrentUser() !== null;

  useEffect(() => {
    if (!signedIn) return;
    void init();
    void loadConversations();
  }, [init, loadConversations, signedIn]);

  const preview = useMemo(
    () => pickPreviewProposal(conversation?.proposals ?? [], previewProposalId),
    [conversation, previewProposalId],
  );

  /** Continue in the side panel, over the page the user came from. */
  const openInPanel = () => {
    setOpen(true);
    router.history.push(returnPath ?? '/');
  };

  return (
    <>
      <AppHeader right={<ServerStatus />} />
      {/* The conversation comes first in the DOM so the page's h1 precedes every h2; grid
          placement (and `order` on phones) still shows the conversation list on the left/top. */}
      <main className="mx-auto grid w-full max-w-[100rem] flex-1 gap-3 p-3 sm:p-4 lg:grid-cols-[16rem_minmax(0,1fr)] xl:grid-cols-[16rem_minmax(0,1fr)_minmax(0,30rem)]">
        <section
          aria-labelledby="assistant-heading"
          className="panel flex h-[75dvh] min-h-[28rem] flex-col overflow-hidden lg:col-start-2 lg:row-start-1 lg:h-[calc(100dvh-6.5rem)]"
        >
          <div className="flex flex-wrap items-center gap-2 border-b border-line px-4 py-3">
            <AssistantIcon className="size-5 text-accent" />
            <h1 id="assistant-heading" className="font-display text-xl font-semibold text-ink">
              Assistant
            </h1>
            <BrainBadge status={status} />
            <button
              type="button"
              hidden={!signedIn}
              onClick={openInPanel}
              className="ml-auto rounded-md border border-line px-2.5 py-1 text-xs text-ink hover:border-line-strong"
            >
              Open in panel
            </button>
          </div>
          {signedIn ? (
            <ConversationView previewProposalId={preview?.id ?? null} onPreview={setPreview} />
          ) : (
            <AssistantSignIn />
          )}
        </section>

        <aside className="panel order-first flex max-h-64 min-h-0 flex-col p-3 lg:order-none lg:col-start-1 lg:row-start-1 lg:max-h-[calc(100dvh-6.5rem)]">
          {signedIn && (
            <ConversationList
              conversations={conversations}
              activeId={conversationId}
              canStartNew={!sending && (conversationId !== null || pending !== null)}
              onSelect={(id) => void selectConversation(id)}
              onNew={newConversation}
              onDelete={deleteConversation}
            />
          )}
        </aside>

        <aside
          aria-labelledby="assistant-preview-heading"
          className="panel flex min-h-0 flex-col gap-3 p-4 lg:col-span-2 xl:col-span-1 xl:max-h-[calc(100dvh-6.5rem)] xl:overflow-y-auto"
        >
          <h2
            id="assistant-preview-heading"
            className="text-xs font-semibold tracking-[0.14em] text-faint uppercase"
          >
            Live preview
          </h2>
          <ProposalPreview proposal={preview} />
        </aside>
      </main>
    </>
  );
}
