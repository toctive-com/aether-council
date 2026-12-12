import type { AgentStatus } from '@aether/shared';

/** Scene colours, mirroring the design tokens in styles/app.css (three needs literal values). */
export const SCENE = {
  background: '#07090f',
  floor: '#121827',
  tier: '#1a2133',
  tierEdge: '#2b3350',
  inlay: '#39425f',
  accent: '#7c86ff',
  column: '#161c2c',
  podium: '#1a2033',
  ink: '#e8eaf4',
} as const;

export const STATUS_COLOR: Record<AgentStatus, string> = {
  idle: '#5c6480',
  consulting: '#56c2f0',
  speaking: '#ffd27a',
  listening: '#8b93c9',
  flagged: '#f5a524',
};

export const prefersReducedMotion = () =>
  typeof window !== 'undefined' &&
  window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true;
