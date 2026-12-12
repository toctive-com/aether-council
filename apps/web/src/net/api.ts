import { API_PREFIX } from '@aether/shared';

/** Base URL of the Nest backend; the web app never runs orchestration itself. */
export const API_URL: string = import.meta.env.VITE_API_URL ?? 'http://localhost:8787';

export function apiUrl(path: string): string {
  return `${API_URL}${API_PREFIX}${path.startsWith('/') ? path : `/${path}`}`;
}

export interface HealthResponse {
  status: 'ok';
  service: string;
  uptimeSeconds: number;
}

export async function fetchHealth(signal?: AbortSignal): Promise<HealthResponse> {
  const res = await fetch(apiUrl('/health'), signal ? { signal } : {});
  if (!res.ok) throw new Error(`Health check failed with HTTP ${res.status}`);
  return (await res.json()) as HealthResponse;
}
