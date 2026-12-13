import { LlmError, type LlmClient, type LlmRequest, type LlmResponse } from './types.js';

/**
 * Per-session token budget. Counts fresh input + output tokens (cache hits are free);
 * once spent, every further call fails fast with BUDGET_EXCEEDED, which the orchestrator
 * reports as a recoverable error per turn.
 */
export class BudgetedLlmClient implements LlmClient {
  readonly provider: LlmClient['provider'];
  readonly models: LlmClient['models'];
  readonly supportsWebSearch: boolean;
  private spent = 0;

  constructor(
    private readonly inner: LlmClient,
    readonly budgetTokens: number,
  ) {
    this.provider = inner.provider;
    this.models = inner.models;
    this.supportsWebSearch = inner.supportsWebSearch === true;
  }

  get spentTokens(): number {
    return this.spent;
  }

  async complete(request: LlmRequest): Promise<LlmResponse> {
    if (this.spent >= this.budgetTokens) {
      throw new LlmError(
        'BUDGET_EXCEEDED',
        `Session token budget exhausted (${this.spent.toLocaleString('en-US')} of ${this.budgetTokens.toLocaleString('en-US')} tokens); raise SESSION_TOKEN_BUDGET to continue`,
      );
    }
    const response = await this.inner.complete(request);
    if (!response.cached) this.spent += response.usage.inputTokens + response.usage.outputTokens;
    return response;
  }
}
