import { notFound } from '@tanstack/react-router';
import {
  API_PREFIX,
  AssistantConversationSchema,
  AssistantConversationSummarySchema,
  AssistantProposalDecisionResponseSchema,
  AssistantStatusSchema,
  SendAssistantMessageResponseSchema,
  SessionArchiveSchema,
  type AssistantConversation,
  type AssistantConversationSummary,
  type AssistantProposal,
  type AssistantStatus,
  type SendAssistantMessageBody,
  type SendAssistantMessageResponse,
  type SessionArchive,
  type CouncilConfig,
  type ProviderKind,
  type SessionMode,
  type SessionView,
} from '@aether/shared';

/**
 * Base URL of the Nest backend; the web app never runs orchestration itself.
 *
 * - Browser: `VITE_API_URL` (build time). An empty value means same origin: production
 *   serves the app and proxies `/api` from one host (see `serve.mjs`).
 * - Server-side rendering: `API_INTERNAL_URL` (runtime) when set, so loaders call the API
 *   over the private network instead of the public URL; otherwise the browser value.
 */
const PUBLIC_API_URL: string = import.meta.env.VITE_API_URL ?? 'http://localhost:8787';
export const API_URL: string =
  (import.meta.env.SSR ? process.env.API_INTERNAL_URL : undefined) || PUBLIC_API_URL;

export function apiUrl(path: string): string {
  return `${API_URL}${API_PREFIX}${path.startsWith('/') ? path : `/${path}`}`;
}

export interface ApiIssue {
  path: string;
  message: string;
}

/** Any non-2xx answer (or unreachable server), with the server's stable error code. */
export class ApiRequestError extends Error {
  override readonly name = 'ApiRequestError';
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly issues: ApiIssue[] = [],
  ) {
    super(message);
  }
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  let res: Response;
  try {
    res = await fetch(apiUrl(path), {
      ...init,
      headers: {
        ...(init.body !== undefined ? { 'content-type': 'application/json' } : {}),
        ...init.headers,
      },
    });
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') throw error;
    throw new ApiRequestError(
      0,
      'NETWORK_ERROR',
      'The council server is unreachable. Is it running?',
    );
  }
  if (res.status === 204 || res.status === 202) return undefined as T;
  const body: unknown = await res.json().catch(() => null);
  if (!res.ok) {
    const err = (body ?? {}) as Partial<{ error: string; message: string; issues: ApiIssue[] }>;
    throw new ApiRequestError(
      res.status,
      err.error ?? `HTTP_${res.status}`,
      err.message ?? `Request failed (${res.status})`,
      err.issues ?? [],
    );
  }
  return body as T;
}

/** Loader helper: turns a 404 into the router's not-found state, which survives SSR serialisation. */
export function rethrowNotFound(error: unknown): never {
  if (error instanceof ApiRequestError && error.status === 404) {
    // TanStack Router's not-found signal is a plain object by design, not an Error.
    // eslint-disable-next-line @typescript-eslint/only-throw-error
    throw notFound();
  }
  throw error;
}

const post = <T>(path: string, payload?: unknown, signal?: AbortSignal) =>
  request<T>(path, {
    method: 'POST',
    ...(payload !== undefined ? { body: JSON.stringify(payload) } : {}),
    ...(signal ? { signal } : {}),
  });

/* ---------------------------------------------------------------- health */

export interface HealthResponse {
  status: 'ok' | 'degraded';
  service: string;
  uptimeSeconds: number;
  database: 'ok' | 'unreachable';
}

export const fetchHealth = (signal?: AbortSignal) =>
  request<HealthResponse>('/health', signal ? { signal } : {});

/* -------------------------------------------------------------- councils */

export interface CouncilSummary {
  id: string;
  name: string;
  description: string;
  isPreset: boolean;
  agentCount: number;
  updatedAt: string;
}

export interface CouncilRecord {
  id: string;
  name: string;
  description: string;
  config: CouncilConfig;
  isPreset: boolean;
  createdAt: string;
  updatedAt: string;
}

const councilPath = (id: string) => `/councils/${encodeURIComponent(id)}`;

export const listCouncils = () => request<CouncilSummary[]>('/councils');
export const getCouncil = (id: string) => request<CouncilRecord>(councilPath(id));
/** Saves a new user council; 409 `COUNCIL_EXISTS` when the id is taken. */
export const createCouncil = (config: unknown) => post<CouncilRecord>('/councils', config);
/** Replaces a user council (built-in councils answer 403 `PRESET_READ_ONLY`). */
export const updateCouncil = (id: string, config: unknown) =>
  request<CouncilRecord>(councilPath(id), { method: 'PUT', body: JSON.stringify(config) });
export const deleteCouncil = (id: string) => request<void>(councilPath(id), { method: 'DELETE' });

/* -------------------------------------------------------------- sessions */

/** Live statuses, plus `interrupted` for sessions a server restart cut short. */
export type SessionStatus =
  'idle' | 'running' | 'awaiting_user' | 'busy' | 'closed' | 'interrupted';

export interface SessionRecord {
  id: string;
  councilId: string;
  councilName: string;
  mode: SessionMode;
  prompt: string;
  seed: number;
  providerKind: ProviderKind;
  status: string;
  lastSeq: number;
  createdAt: string;
  updatedAt: string;
}

export interface SessionDetail {
  session: SessionRecord;
  status: SessionStatus;
  live: boolean;
  view: SessionView | null;
}

export interface CreateSessionInput {
  councilId: string;
  mode: SessionMode;
  prompt: string;
  seed?: number;
  pacing?: { speed?: number; paused?: boolean };
}

const sessionPath = (id: string, rest = '') => `/sessions/${encodeURIComponent(id)}${rest}`;

export const createSession = (input: CreateSessionInput) => post<SessionDetail>('/sessions', input);
export const listSessions = () => request<(SessionRecord & { live: boolean })[]>('/sessions');
export const getSession = (id: string) => request<SessionDetail>(sessionPath(id));

export const sessionCommands = {
  spotlight: (id: string, agentId: string | null) =>
    post<void>(sessionPath(id, '/spotlight'), { agentId }),
  message: (id: string, text: string) => post<void>(sessionPath(id, '/messages'), { text }),
  invite: (id: string, agentId: string) => post<void>(sessionPath(id, '/invite'), { agentId }),
  dismiss: (id: string, agentId: string) => post<void>(sessionPath(id, '/dismiss'), { agentId }),
  pacing: (id: string, change: { speed?: number; paused?: boolean; step?: true }) =>
    post<void>(sessionPath(id, '/pacing'), change),
  close: (id: string) => post<void>(sessionPath(id, '/close')),
};

/** The full event log of a stored session, as its JSON archive (the replay source). */
export async function fetchSessionArchive(id: string): Promise<SessionArchive> {
  const body = await request<unknown>(sessionPath(id, '/export?format=json'));
  return SessionArchiveSchema.parse(body);
}

export const sessionStreamUrl = (id: string, afterSeq: number) =>
  apiUrl(sessionPath(id, `/stream?after=${afterSeq}`));
export const sessionExportUrl = (id: string, format: 'json' | 'md' | 'html') =>
  apiUrl(sessionPath(id, `/export?format=${format}`));

/* ------------------------------------------------------------- assistant */

const conversationPath = (id: string, rest = '') =>
  `/assistant/conversations/${encodeURIComponent(id)}${rest}`;
const proposalPath = (id: string, action: 'confirm' | 'reject') =>
  `/assistant/proposals/${encodeURIComponent(id)}/${action}`;

/**
 * The platform assistant. Responses are parsed with the shared schemas, so a server that
 * drifted from the contract fails loudly here instead of deep inside a component.
 */
export const assistantApi = {
  status: async (): Promise<AssistantStatus> =>
    AssistantStatusSchema.parse(await request<unknown>('/assistant/status')),

  listConversations: async (): Promise<AssistantConversationSummary[]> =>
    AssistantConversationSummarySchema.array().parse(
      await request<unknown>('/assistant/conversations'),
    ),

  createConversation: async (title?: string): Promise<AssistantConversation> =>
    AssistantConversationSchema.parse(
      await post<unknown>('/assistant/conversations', title === undefined ? {} : { title }),
    ),

  /** 404 `CONVERSATION_NOT_FOUND` once it was deleted. */
  getConversation: async (id: string): Promise<AssistantConversation> =>
    AssistantConversationSchema.parse(await request<unknown>(conversationPath(id))),

  deleteConversation: (id: string): Promise<void> =>
    request<void>(conversationPath(id), { method: 'DELETE' }),

  sendMessage: async (
    id: string,
    body: SendAssistantMessageBody,
  ): Promise<SendAssistantMessageResponse> =>
    SendAssistantMessageResponseSchema.parse(
      await post<unknown>(conversationPath(id, '/messages'), body),
    ),

  /** 409 `PROPOSAL_STALE` (stored as stale) or `PROPOSAL_DECIDED`; 404 when unknown. */
  confirmProposal: async (id: string): Promise<AssistantProposal> =>
    AssistantProposalDecisionResponseSchema.parse(await post<unknown>(proposalPath(id, 'confirm')))
      .proposal,

  rejectProposal: async (id: string): Promise<AssistantProposal> =>
    AssistantProposalDecisionResponseSchema.parse(await post<unknown>(proposalPath(id, 'reject')))
      .proposal,
};
