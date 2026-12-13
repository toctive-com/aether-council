/**
 * What the assistant knows about the platform, bundled with the server so `explain` works
 * offline and in demo mode. Facts come from README.md, docs/COUNCIL_CONFIG.md and the
 * user guide (docs/user-guide.html); keep them in sync when those change.
 */

export interface KnowledgeSection {
  /** Stable id, e.g. `modes`. */
  readonly id: string;
  readonly title: string;
  /** Words people use when asking about this section; matched with a light stem. */
  readonly keywords: readonly string[];
  readonly text: string;
}

export const KNOWLEDGE: readonly KnowledgeSection[] = [
  {
    id: 'overview',
    title: 'What AetherCouncil is',
    // prettier-ignore
    keywords: ['aethercouncil', 'platform', 'app', 'overview', 'idea', 'about', 'council', 'hall', 'start', 'convene', 'begin'],
    text: [
      'AetherCouncil puts your question in front of a council of AI members in a hall. Each member owns a narrow lane (for example security, unit economics or delivery), may only make claims inside it, and hands anything else to the member who owns it.',
      'To start: on the start page pick a council (built in: Strategy, Programming, Design) and a mode (Problem Analysis, Open Debate, Goal & Execution Plan), write a prompt of up to 4,000 characters or press a sample, then press Convene (Ctrl/⌘ + Enter). "Start paused" lets you step through from the first beat.',
      'A round runs: Dispatching → Sub-agents working → Council round → Cross-examination (debate) or Linking the plan (goal) → Synthesis → Awaiting you. Pace controls: 1x / 1.5x / 2x, Pause (also stops new model calls) and Step (one beat while paused).',
    ].join('\n'),
  },
  {
    id: 'modes',
    title: 'The three modes: problem, debate, goal',
    // prettier-ignore
    keywords: ['mode', 'modes', 'problem', 'analysis', 'debate', 'goal', 'plan', 'execution', 'motion', 'difference', 'cross', 'examination', 'challenge'],
    text: [
      'Problem Analysis: sub-agents research, each member analyses the problem strictly from its lane, then a synthesis. You get one focused analysis per lane, with deferrals showing the hand-offs.',
      'Open Debate: sub-agents research, each member takes a position, members whose lanes intersect cross-examine each other (up to 3 challenges per session, each defended), then a synthesis. A member can challenge another only on a tag it watches.',
      "Goal & Execution Plan: members propose steps in their own lane with acceptance criteria, link them to other lanes' steps, and the council stitches one plan. The Execution plan view shows one row per member, dependencies (solid arrows cross lanes, dashed stay inside one), and the critical path in gold. Select a step for its acceptance criteria; cycles are flagged.",
    ].join('\n'),
  },
  {
    id: 'floor',
    title: 'The floor, spotlight, @mentions and raised hands',
    // prettier-ignore
    keywords: ['floor', 'spotlight', 'mention', 'mentions', 'at', 'all', '1-on-1', 'one', 'hand', 'hands', 'raise', 'raised', 'invite', 'dismiss', 'ping', 'question', 'ask', 'talk', 'message'],
    text: [
      'When the opening round ends the phase becomes "Awaiting you" and the floor panel opens under the hall.',
      'No mention: the whole council replies in order. @economics (or a short handle like @eco): only that member replies. @all: every member replies. A preview line shows who will answer. Enter sends, Shift + Enter adds a line.',
      'Spotlight / Discuss 1-on-1: the chosen member answers you first while the others listen; End 1-on-1 returns to the whole council.',
      'Raised hands (✋): when the spotlighted member makes a claim on a topic another member watches (or that hits two of its signals), that member raises a hand with its reason, marked info, notable or critical. Invite lets it speak; Dismiss lowers the hand.',
    ].join('\n'),
  },
  {
    id: 'sub-agents',
    title: 'Sub-agents',
    // prettier-ignore
    keywords: ['sub-agent', 'subagent', 'sub', 'agents', 'squad', 'researcher', 'finding', 'findings', 'sources', 'cite', 'kind', 'kinds'],
    text: [
      'Each member has 2–4 private sub-agents. At the start of every session each one receives only the prompt and its own task, reports one finding with a severity (info, notable, critical) to its member, and never speaks in the hall. Members cite the sub-agents they relied on as Sources.',
      "A sub-agent covers a non-empty subset of its member's lanes. Kinds: check, simulation, draft, estimate. Sub-agent ids are unique across the whole council and must differ from member ids.",
    ].join('\n'),
  },
  {
    id: 'scopes',
    title: 'Lanes, tags, signals, deferrals and watches',
    // prettier-ignore
    keywords: ['lane', 'lanes', 'scope', 'scopes', 'tag', 'tags', 'signal', 'signals', 'keyword', 'deferral', 'deferrals', 'defer', 'watch', 'watches', 'watched', 'guardrail', 'out', 'outside', 'intersection'],
    text: [
      'A lane (scope) is what a member may reason about: a one-sentence summary plus in-scope items. Each item has a tag like sec.access (owned by exactly one member in the council), a label, and signal keywords that tell the system when text touches it.',
      "Every claim must carry one of the speaker's own tags. A claim on another member's tag is dropped and turned into a deferral: \"Outside my scope — deferring to <member> on <topic>.\" Out-of-scope rules name topics a member must not answer and who to defer them to; without a rule the target is found from the other members' signals.",
      "Watches are other members' tags whose claims affect a member's lane. Watching is what allows cross-examination in debates and is the strongest trigger for raised hands. A member cannot watch its own tags. Design lanes that overlap at their edges to get debate and hand-raises.",
    ].join('\n'),
  },
  {
    id: 'editor',
    title: 'Council editor rules',
    // prettier-ignore
    keywords: ['editor', 'create', 'new', 'edit', 'copy', 'rules', 'limit', 'limits', 'member', 'members', 'maximum', 'minimum', 'unique', 'id', 'ids', 'preset', 'presets', 'built-in', 'read-only', 'import', 'export', 'json', 'validation', 'valid'],
    text: [
      'A council has 2–64 members; each member has 2–4 sub-agents and at least one lane. Ids are lowercase slugs (2–48 characters, like security-risk); "all" is reserved for @all. Member ids and names are unique, each tag has one owner, sub-agent ids are unique council-wide, deferrals point at real members (never itself), watched tags must exist and belong to someone else.',
      'The three built-in councils (Strategy, Programming, Design) are read-only: press Copy (or ask me to copy one) to start from it. New council opens the editor; your councils get Edit and Delete and appear in the start page picker.',
      'The editor shows the same council as a form and as JSON, checks every rule as you type, and renaming a member or tag updates every reference. Import JSON / Export JSON load and download a council; nothing is saved until Create council / Save changes. Editing a council never changes past or running sessions: each session keeps its own snapshot.',
    ].join('\n'),
  },
  {
    id: 'replay-export',
    title: 'Sessions, replay and exports',
    // prettier-ignore
    keywords: ['session', 'sessions', 'replay', 'export', 'exports', 'download', 'markdown', 'html', 'json', 'archive', 'ended', 'interrupted', 'live', 'speed', 'idle', 'resume', 'reload'],
    text: [
      'Sessions in the top bar lists recent sessions, marked Live, Ended or Interrupted. Each has Open, Replay and downloads; a session page has the same under Replay and Export.',
      'Replay rebuilds the hall and transcript from the stored event log, so it matches the original exactly: play/pause, 0.5x to 16x, step beat by beat, scrub (marks are phase changes), jump to start or end.',
      'Downloads: JSON archive (complete event record; re-open it via Sessions → Replay an archive file, read locally, nothing uploaded), Markdown report (transcript, cited summary, plan, scope audit), and a self-contained HTML page with per-member filters.',
      'A session ends when closed, after 2 hours idle (by default) or when the server restarts; ended sessions can still be opened, replayed and downloaded, but not continued. Reloading a live session resumes it where it was.',
    ].join('\n'),
  },
  {
    id: 'transcript',
    title: 'Transcript and council summary',
    // prettier-ignore
    keywords: ['transcript', 'summary', 'summaries', 'citation', 'citations', 'chip', 'synthesis', 'chair', 'tab', 'focus', 'message', 'messages', 'cut', 'short'],
    text: [
      'The Council transcript is the full record. Each message shows its scope tags (the topics claimed) and Sources (sub-agents cited); deferrals and "vs" cross-examination markers appear inline. Select a member (click, or Tab and Enter) to switch to its tab: its messages, its sub-agents\' findings, deferrals to and from it. Goal mode adds a Goal plan tab.',
      'When the round ends the Council summary appears under the hall: the chair\'s overview, then one card per member. Every point has citation chips; clicking one jumps to the message it restates in the All council tab. The summary is also in replays and the Markdown/HTML downloads. "Cut short" marks a message interrupted when the session closed.',
    ].join('\n'),
  },
  {
    id: 'providers',
    title: 'Demo mode and live model providers',
    // prettier-ignore
    keywords: ['demo', 'mock', 'model', 'models', 'llm', 'provider', 'providers', 'openrouter', 'openai', 'anthropic', 'claude', 'gemini', 'ollama', 'key', 'keys', 'api', 'budget', 'token', 'tokens', 'cost', 'price', 'pricing', 'pay', 'bill', 'cache', 'replay', 'real', 'live', 'seed', 'default', 'inherit'],
    text: [
      'Without a model the app runs in demo mode: a deterministic engine with no model calls and no cost; the same prompt and seed always produce the same session. Guests always get demo mode.',
      "Signed-in users get real models by saving their own OpenRouter key under Settings (account menu, top right). The key is checked with OpenRouter, stored encrypted and never shown again, only its last four characters; their sessions and this assistant then run on it and OpenRouter bills them. Without a key they get demo mode, unless the operator lets accounts use the server's own provider (PLATFORM_KEY_FOR_USERS=true).",
      'Which model runs where: a council can pick one model for its members and one for its sub-agents, and any member or sub-agent can pick its own. Unset choices inherit, most specific first: sub-agent or member, then the council, then the user\'s default models (Settings), then the server default. The editor\'s model dropdowns list OpenRouter models that support structured output, with prices per million tokens and context size; I can change models too ("use model anthropic/claude-haiku-5.5 for this council").',
      "Operators: LLM_PROVIDER in .env (openrouter, openai — also Ollama/LM Studio via OPENAI_BASE_URL —, anthropic or gemini) with its key and COUNCIL_MODEL / SUBAGENT_MODEL sets the server's own provider; keys stay on the server.",
      'SESSION_TOKEN_BUDGET=auto caps fresh tokens per session (20,000 per member plus 4,000 per sub-agent); when spent, further turns are skipped with a visible message. Every response is cached; LLM_REPLAY=1 re-runs sessions from the cache only. Replies are checked against the lanes before they are shown.',
    ].join('\n'),
  },
  {
    id: 'hall',
    title: 'The hall: 3D, 2D and camera',
    // prettier-ignore
    keywords: ['hall', '3d', '2d', 'camera', 'webgl', 'view', 'orbit', 'zoom', 'seat', 'seats', 'amphitheater', 'keyboard', 'accessibility'],
    text: [
      'Where WebGL works the hall is a 3D chamber; the 3D / 2D switch in its corner swaps to a flat diagram and is remembered per browser (?view=2d forces 2D; the app falls back to 2D if 3D fails). Drag to orbit, right-drag or two fingers to pan, wheel or pinch to zoom; Overview, Focus, Table and Reset view animate the camera.',
      'Large councils (up to 64) sit in a tiered amphitheater. Every seat is a labelled button for keyboard and screen-reader users (Tab, then arrow keys, Home/End, Enter or Space to select).',
    ].join('\n'),
  },
  {
    id: 'head',
    title: 'The Head of Council',
    // prettier-ignore
    keywords: ['head', 'chief', 'chair', 'chairman', 'manager', 'moderator', 'admin', 'lead', 'leader', 'manage', 'run', 'running', 'direct', 'summary', 'summarise', 'summarize', 'recap', 'private', 'side', 'ask'],
    text: [
      'Every council has a Head of Council: a session-level agent that is not a member (no lane, no seat). On a session page, open the Head of Council panel to chat with it privately; members never see that chat.',
      'It answers questions about the session, summarises it so far with links to the messages it rests on, tells you who disagrees, and, when you ask, puts questions to members (they answer in the transcript, in their lanes) and runs the floor: starting or ending a 1-on-1, inviting or dismissing raised hands, pausing and resuming. Every action it takes appears in the transcript. Only you can close a session.',
      'You can talk to it at any time, also during the opening round; members can only be addressed once the round is over. In demo mode it understands fixed requests ("summarise so far", "who disagrees?", "ask Security about P", "1-on-1 with X", "pause"; say "help" in its panel).',
      'In the council editor you can rename it, give it instructions (for example "push for a decision") and pick its model; by default it uses the members\' model. It has its own token budget, so chatting with it never uses up the members\' budget.',
    ].join('\n'),
  },
  {
    id: 'web',
    title: 'Links and web search',
    // prettier-ignore
    keywords: ['link', 'links', 'url', 'urls', 'page', 'pages', 'website', 'web', 'internet', 'online', 'search', 'browse', 'source', 'sources', 'article', 'read', 'fetch', 'google', 'cite', 'citation', 'citations'],
    text: [
      "Links: when a signed-in user puts links (http or https) in a session prompt, a message to the council or a question to the Head of Council, the server reads those pages and every member sees their text as a source (src-1, src-2, …) it can cite. Up to 5 links per message and 20 per session; PDFs, images, private network addresses and pages that need JavaScript or a sign-in cannot be read, and the session says so. Guests' links are not read.",
      'Web search is a council setting (council editor → Web search, or ask me): Off (the default), Sub-agents search (each sub-agent runs one web search for its task) or Sub-agents and members search (members also search for their opening positions and their answers to you). Pages found become sources for that member only. Searching needs a live OpenRouter model and costs extra on the OpenRouter bill (about 2 cents per search, plus the tokens of the pages the model reads); in demo mode the session says search is unavailable and runs without it.',
      "Sources show in the session's Sources panel, as chips on the claims and findings that cite them, and in exports.",
    ].join('\n'),
  },
  {
    id: 'accounts',
    title: 'Accounts, privacy and templates',
    // prettier-ignore
    keywords: ['account', 'accounts', 'sign', 'signin', 'login', 'log', 'logout', 'signup', 'register', 'password', 'email', 'private', 'privacy', 'share', 'shared', 'guest', 'template', 'templates', 'clone', 'settings', 'profile', 'people', 'others', 'other', 'visible', 'see', 'mine'],
    text: [
      'Sign in (or create an account with an email and a password of at least 10 characters) from the top right. Your councils, sessions and assistant conversations are private to your account; nobody else can see or open them.',
      'The built-in councils are shared templates: everyone can view and convene them, nobody can change them. Clone one on the Councils page to get your own copy, opened in the editor.',
      'Guests can convene the templates in demo mode; making councils, keeping sessions and using me need an account. Forgot your password? Ask the operator of this server to reset it.',
      'Settings (account menu) holds your OpenRouter key and your default models.',
    ].join('\n'),
  },
  {
    id: 'assistant',
    title: 'The assistant and how confirming works',
    // prettier-ignore
    keywords: ['assistant', 'you', 'chat', 'confirm', 'reject', 'proposal', 'proposals', 'card', 'stale', 'undo', 'safe', 'safety', 'help', 'can', 'do'],
    text: [
      'I can list and explain councils and sessions, list the models a council can use, design new councils, add, change or remove members, lanes and sub-agents, change which model a council, member, sub-agent or the Head of Council uses, delete your councils, and start sessions.',
      'Reading happens immediately. Every change (create, edit, delete, start a session) is a proposal first: a validated preview or diff in a card. Nothing changes until you press Confirm; Reject discards it. If the council changed after I proposed an edit, confirming marks the proposal stale and I can redo it against the current version. Built-in councils are read-only, so I propose a copy instead. There is no undo after confirming, but councils can be edited again.',
      'In demo mode I understand a fixed set of plain commands (say "help" for the list); with a live model I understand free-form requests.',
    ].join('\n'),
  },
];

/** Words that carry no topic; dropped from queries before scoring. */
const STOPWORDS: ReadonlySet<string> = new Set([
  'a', 'an', 'and', 'are', 'can', 'do', 'does', 'for', 'how', 'i', 'in', 'is', 'it', 'me',
  'my', 'of', 'on', 'or', 'the', 'this', 'to', 'what', 'whats', 'when', 'where', 'which',
  'who', 'why', 'with', 'work', 'works', 'explain', 'tell', 'about', 'please', 'mean', 'means',
]); // prettier-ignore

/** Lowercase words of a query, without stopwords. */
function queryWords(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[’']/g, '')
    .split(/[^\p{L}\p{N}@-]+/u)
    .map((word) => word.replace(/^[@-]+|[-]+$/g, ''))
    .filter((word) => word.length >= 2 && !STOPWORDS.has(word));
}

/** Plural- and suffix-tolerant word equality ("deferrals" ~ "deferral", "modes" ~ "mode"). */
function sameWord(a: string, b: string): boolean {
  if (a === b) return true;
  const stem = (w: string) => w.replace(/(?:ies|es|s|ing|ed)$/, '');
  return a.length >= 4 && b.length >= 4 && stem(a) === stem(b);
}

/** Relevance of a section to the query words: keywords weigh 3, title words 2, body words 1. */
export function scoreSection(section: KnowledgeSection, words: readonly string[]): number {
  const titleWords = queryWords(section.title);
  const bodyWords = new Set(queryWords(section.text));
  let score = 0;
  for (const word of words) {
    if (section.keywords.some((k) => sameWord(k, word))) score += 3;
    if (titleWords.some((t) => sameWord(t, word))) score += 2;
    if ([...bodyWords].some((b) => sameWord(b, word))) score += 1;
  }
  return score;
}

export interface ExplainResult {
  /** Best sections first; empty when nothing matched. */
  sections: KnowledgeSection[];
}

/** At most this many sections answer one question, so replies stay short. */
const MAX_SECTIONS = 2;

/**
 * Picks the sections that best answer `topic`: the top scorer, plus the runner-up when it
 * scores at least half as much. Ties keep the order of {@link KNOWLEDGE}.
 */
export function explain(topic: string): ExplainResult {
  const words = queryWords(topic);
  if (words.length === 0) return { sections: [] };
  const ranked = KNOWLEDGE.map((section, order) => ({
    section,
    order,
    score: scoreSection(section, words),
  }))
    .filter((entry) => entry.score > 0)
    .sort((a, b) => b.score - a.score || a.order - b.order);
  const best = ranked[0];
  if (best === undefined) return { sections: [] };
  return {
    sections: ranked
      .slice(0, MAX_SECTIONS)
      .filter((entry) => entry.score * 2 >= best.score)
      .map((entry) => entry.section),
  };
}

/** Section titles, for "I can explain …" replies. */
export const KNOWLEDGE_TOPICS: readonly string[] = KNOWLEDGE.map((section) => section.title);
