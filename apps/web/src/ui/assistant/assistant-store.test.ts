import { beforeEach, describe, expect, it, vi } from 'vitest';
import type * as api from '../../net/api';
import { ApiRequestError } from '../../net/api';
import { conversation, editProposal, message, proposal } from './assistant.fixtures';
import {
  CONVERSATION_STORAGE_KEY,
  mergeTurn,
  resetAssistantStore,
  useAssistantStore,
} from './assistant-store';

const mocked = vi.hoisted(() => ({
  status: vi.fn(),
  listConversations: vi.fn(),
  createConversation: vi.fn(),
  getConversation: vi.fn(),
  deleteConversation: vi.fn(),
  sendMessage: vi.fn(),
  confirmProposal: vi.fn(),
  rejectProposal: vi.fn(),
}));

vi.mock('../../net/api', async (importOriginal) => ({
  ...(await importOriginal<typeof api>()),
  assistantApi: mocked,
}));

const store = () => useAssistantStore.getState();
const notFound = () => new ApiRequestError(404, 'CONVERSATION_NOT_FOUND', 'No conversation');
const context = { route: '/' };

beforeEach(() => {
  for (const fn of Object.values(mocked)) fn.mockReset();
  mocked.status.mockResolvedValue({ brain: 'rules', provider: 'mock', model: null });
  localStorage.clear();
  resetAssistantStore();
});

describe('assistant store', () => {
  it('restores the stored conversation and the brain status on init, once', async () => {
    localStorage.setItem(CONVERSATION_STORAGE_KEY, 'c1');
    mocked.getConversation.mockResolvedValue(conversation({ messages: [message()] }));
    await store().init();
    await store().init();
    expect(mocked.getConversation).toHaveBeenCalledTimes(1);
    expect(mocked.getConversation).toHaveBeenCalledWith('c1');
    expect(store().conversation?.messages).toHaveLength(1);
    expect(store().status?.brain).toBe('rules');
  });

  it('starts fresh when the stored conversation was deleted', async () => {
    localStorage.setItem(CONVERSATION_STORAGE_KEY, 'gone');
    mocked.getConversation.mockRejectedValue(notFound());
    await store().init();
    expect(store().conversationId).toBeNull();
    expect(store().error).toBeNull();
    expect(localStorage.getItem(CONVERSATION_STORAGE_KEY)).toBeNull();
  });

  it('reports a failed load as a retryable error', async () => {
    localStorage.setItem(CONVERSATION_STORAGE_KEY, 'c1');
    mocked.getConversation.mockRejectedValueOnce(
      new ApiRequestError(0, 'NETWORK_ERROR', 'The council server is unreachable.'),
    );
    await store().init();
    expect(store().error).toMatchObject({ action: 'load' });
    mocked.getConversation.mockResolvedValue(conversation());
    await store().retry();
    expect(store().error).toBeNull();
    expect(store().conversation?.id).toBe('c1');
  });

  it('creates the conversation with the first message and remembers it', async () => {
    mocked.createConversation.mockResolvedValue(conversation());
    const reply = message({ seq: 2, role: 'assistant', text: 'Proposal', proposalId: 'p1' });
    mocked.sendMessage.mockResolvedValue({
      messages: [message({ text: 'create a council' }), reply],
      proposals: [proposal()],
    });
    expect(await store().send('  create a council  ', { route: '/councils' })).toBe(true);
    expect(mocked.sendMessage).toHaveBeenCalledWith('c1', {
      text: 'create a council',
      context: { route: '/councils' },
    });
    expect(store().conversation?.messages.map((m) => m.seq)).toEqual([1, 2]);
    expect(store().conversation?.proposals.map((p) => p.id)).toEqual(['p1']);
    expect(store().pending).toBeNull();
    expect(store().sending).toBe(false);
    expect(localStorage.getItem(CONVERSATION_STORAGE_KEY)).toBe('c1');
  });

  it('keeps a failed message for a retry', async () => {
    useAssistantStore.setState({ conversationId: 'c1', conversation: conversation() });
    mocked.sendMessage.mockRejectedValueOnce(
      new ApiRequestError(0, 'NETWORK_ERROR', 'The council server is unreachable.'),
    );
    expect(await store().send('hello', context)).toBe(false);
    expect(store().pending).toEqual({ text: 'hello', context, failed: true });
    expect(store().error).toMatchObject({
      action: 'send',
      message: 'The council server is unreachable.',
    });

    mocked.sendMessage.mockResolvedValue({
      messages: [message({ text: 'hello' }), message({ seq: 2, role: 'assistant' })],
      proposals: [],
    });
    await store().retry();
    expect(mocked.sendMessage).toHaveBeenCalledTimes(2);
    expect(store().pending).toBeNull();
    expect(store().error).toBeNull();
  });

  it('continues in a new conversation when the active one was deleted', async () => {
    useAssistantStore.setState({
      conversationId: 'old',
      conversation: conversation({ id: 'old' }),
    });
    mocked.sendMessage.mockRejectedValueOnce(notFound()).mockResolvedValue({
      messages: [message(), message({ seq: 2, role: 'assistant' })],
      proposals: [],
    });
    mocked.createConversation.mockResolvedValue(conversation({ id: 'fresh' }));
    expect(await store().send('hi', context)).toBe(true);
    expect(mocked.sendMessage).toHaveBeenLastCalledWith('fresh', { text: 'hi', context });
    expect(store().conversationId).toBe('fresh');
    expect(store().conversation?.messages).toHaveLength(2);
  });

  it('drops a reply for a conversation the user left meanwhile', async () => {
    useAssistantStore.setState({ conversationId: 'c1', conversation: conversation() });
    let resolve: (value: unknown) => void = () => undefined;
    mocked.sendMessage.mockReturnValue(new Promise((r) => (resolve = r)));
    const sent = store().send('hi', context);
    store().newConversation();
    resolve({ messages: [message()], proposals: [] });
    expect(await sent).toBe(false);
    expect(store().conversation).toBeNull();
  });

  it('confirms a proposal and reloads the conversation', async () => {
    useAssistantStore.setState({ conversationId: 'c1', conversation: conversation() });
    const applied = proposal({ status: 'applied', result: { councilId: 'legal-review' } });
    mocked.confirmProposal.mockResolvedValue(applied);
    mocked.getConversation.mockResolvedValue(conversation({ proposals: [applied] }));
    expect(await store().confirm('p1')).toEqual(applied);
    expect(mocked.confirmProposal).toHaveBeenCalledWith('p1');
    expect(store().conversation?.proposals[0]?.status).toBe('applied');
    expect(store().decidingId).toBeNull();
  });

  it('reloads without an error when a proposal turned stale', async () => {
    useAssistantStore.setState({ conversationId: 'c1', conversation: conversation() });
    mocked.confirmProposal.mockRejectedValue(
      new ApiRequestError(409, 'PROPOSAL_STALE', 'It changed'),
    );
    const stale = editProposal({ status: 'stale' });
    mocked.getConversation.mockResolvedValue(conversation({ proposals: [stale] }));
    expect(await store().confirm('p-edit')).toBeNull();
    expect(store().error).toBeNull();
    expect(store().conversation?.proposals[0]?.status).toBe('stale');
  });

  it('offers a retry when a decision does not reach the server', async () => {
    useAssistantStore.setState({ conversationId: 'c1', conversation: conversation() });
    mocked.rejectProposal.mockRejectedValueOnce(
      new ApiRequestError(0, 'NETWORK_ERROR', 'Unreachable'),
    );
    await store().reject('p1');
    expect(store().error).toEqual({ action: 'reject', message: 'Unreachable', targetId: 'p1' });
    mocked.rejectProposal.mockResolvedValue(proposal({ status: 'rejected' }));
    mocked.getConversation.mockResolvedValue(conversation());
    await store().retry();
    expect(mocked.rejectProposal).toHaveBeenCalledTimes(2);
    expect(store().error).toBeNull();
  });

  it('forgets the active conversation when it is deleted', async () => {
    localStorage.setItem(CONVERSATION_STORAGE_KEY, 'c1');
    useAssistantStore.setState({
      conversationId: 'c1',
      conversation: conversation(),
      conversations: [conversation(), conversation({ id: 'c2' })],
    });
    mocked.deleteConversation.mockResolvedValue(undefined);
    expect(await store().deleteConversation('c1')).toBe(true);
    expect(store().conversationId).toBeNull();
    expect(store().conversations?.map((c) => c.id)).toEqual(['c2']);
    expect(localStorage.getItem(CONVERSATION_STORAGE_KEY)).toBeNull();
  });

  it('selects another conversation and loads it', async () => {
    mocked.getConversation.mockResolvedValue(conversation({ id: 'c2' }));
    await store().selectConversation('c2');
    expect(store().conversation?.id).toBe('c2');
    expect(localStorage.getItem(CONVERSATION_STORAGE_KEY)).toBe('c2');
  });

  it("forgets the previous account's conversations on reset", async () => {
    localStorage.setItem(CONVERSATION_STORAGE_KEY, 'c1');
    mocked.getConversation.mockResolvedValue(conversation());
    await store().init();
    useAssistantStore.setState({
      open: true,
      draft: 'half-typed',
      conversations: [conversation()],
    });
    store().reset();
    expect(store()).toMatchObject({
      open: false,
      initialized: false,
      conversationId: null,
      conversation: null,
      conversations: null,
      draft: '',
    });
    expect(localStorage.getItem(CONVERSATION_STORAGE_KEY)).toBeNull();
  });

  it('toggles the panel', () => {
    store().toggle();
    expect(store().open).toBe(true);
    store().setOpen(false);
    expect(store().open).toBe(false);
  });
});

describe('mergeTurn', () => {
  it('appends new messages and replaces proposals by id', () => {
    const before = conversation({
      messages: [message()],
      proposals: [proposal()],
    });
    const merged = mergeTurn(before, {
      messages: [
        message(),
        message({ seq: 2, role: 'assistant', createdAt: '2026-12-12T11:00:00.000Z' }),
      ],
      proposals: [proposal({ status: 'applied' }), editProposal()],
    });
    expect(merged.messages.map((m) => m.seq)).toEqual([1, 2]);
    expect(merged.proposals.map((p) => [p.id, p.status])).toEqual([
      ['p1', 'applied'],
      ['p-edit', 'pending'],
    ]);
    expect(merged.updatedAt).toBe('2026-12-12T11:00:00.000Z');
  });
});
