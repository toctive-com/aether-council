import type { SessionMode } from '@aether/shared';

export interface SamplePrompt {
  label: string;
  mode: SessionMode;
  text: string;
}

/** One sample per mode: an architecture dilemma, a pricing/scope debate and a launch goal. */
export const SAMPLE_PROMPTS: readonly SamplePrompt[] = [
  {
    label: 'Architecture dilemma',
    mode: 'problem',
    text: 'Our checkout is a single monolith that slows down every Black Friday. Should we split it into microservices before the next peak season, with a team of 12 engineers and eight weeks?',
  },
  {
    label: 'Pricing debate',
    mode: 'debate',
    text: 'Motion: launch with one flat price of $29 per month and remove the free tier entirely, even though most of our sign-ups start on free.',
  },
  {
    label: 'Launch goal',
    mode: 'goal',
    text: 'Launch a self-serve analytics add-on for our existing B2B customers within one quarter, with SSO, usage-based billing and a public beta in week 8.',
  },
];
