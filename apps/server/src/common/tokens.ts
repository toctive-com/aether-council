/** DI tokens for providers that are not classes. */
export const SERVER_CONFIG = Symbol('SERVER_CONFIG');
export const DATABASE = Symbol('DATABASE');
export const ENGINE_FACTORY = Symbol('ENGINE_FACTORY');
export const CLOCK = Symbol('CLOCK');
/** The assistant brain for the server's own provider settings (or a test's fixed brain). */
export const PLATFORM_ASSISTANT_BRAIN = Symbol('PLATFORM_ASSISTANT_BRAIN');
/** Picks the brain answering a given user (see AssistantBrainSource). */
export const ASSISTANT_BRAINS = Symbol('ASSISTANT_BRAINS');
