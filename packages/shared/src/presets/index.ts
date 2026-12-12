import { CouncilConfigSchema, type CouncilConfig } from '../schema/council.js';
import { designCouncil } from './design-council.js';
import { programmingCouncil } from './programming-council.js';
import { strategyCouncil } from './strategy-council.js';

export const DEFAULT_COUNCIL_ID = strategyCouncil.id;

/**
 * Built-in councils, validated at import time so a broken preset fails fast in every
 * consumer (server boot, web build, tests) instead of at session start.
 */
export const PRESET_COUNCILS: readonly CouncilConfig[] = Object.freeze(
  [strategyCouncil, programmingCouncil, designCouncil].map((c) => CouncilConfigSchema.parse(c)),
);

export function findPresetCouncil(id: string): CouncilConfig | undefined {
  return PRESET_COUNCILS.find((c) => c.id === id);
}
