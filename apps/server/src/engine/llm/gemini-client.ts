import { FinishReason, GoogleGenAI } from '@google/genai';
import { LlmError, modelFor, type LlmClient, type LlmRequest, type LlmResponse } from './types.js';

/** The slice of the Gemini SDK this client uses; lets tests substitute it. */
export interface GeminiModels {
  generateContent: GoogleGenAI['models']['generateContent'];
}

export interface GeminiClientOptions {
  apiKey: string;
  models: { council: string; subAgent: string };
  temperature: number | null;
  /** Test seam: replaces `new GoogleGenAI(...).models`. */
  sdkModels?: GeminiModels;
}

/** Gemini via `@google/genai`, with JSON output constrained by `responseJsonSchema`. */
export class GeminiClient implements LlmClient {
  readonly provider = 'gemini' as const;
  readonly models: { council: string; subAgent: string };
  private readonly sdk: GeminiModels;

  constructor(private readonly options: GeminiClientOptions) {
    this.models = options.models;
    this.sdk = options.sdkModels ?? new GoogleGenAI({ apiKey: options.apiKey }).models;
  }

  async complete(request: LlmRequest): Promise<LlmResponse> {
    const model = modelFor(this, request.tier);
    const response = await this.sdk.generateContent({
      model,
      contents: request.user,
      config: {
        systemInstruction: request.system,
        responseMimeType: 'application/json',
        responseJsonSchema: request.schema.json,
        maxOutputTokens: request.maxTokens,
        ...(this.options.temperature !== null ? { temperature: this.options.temperature } : {}),
        ...(request.seed !== undefined ? { seed: request.seed } : {}),
        ...(request.signal ? { abortSignal: request.signal } : {}),
      },
    });

    const finish = response.candidates?.[0]?.finishReason;
    if (
      response.promptFeedback?.blockReason ||
      finish === FinishReason.SAFETY ||
      finish === FinishReason.PROHIBITED_CONTENT
    ) {
      throw new LlmError('REFUSAL', `${model} declined the request`);
    }
    if (finish === FinishReason.MAX_TOKENS) {
      throw new LlmError('TRUNCATED', `${model} hit the ${request.maxTokens}-token output limit`);
    }
    const text = response.text ?? '';
    if (text.trim() === '') throw new LlmError('EMPTY_RESPONSE', `${model} returned no text`);
    return {
      text,
      model: response.modelVersion ?? model,
      usage: {
        inputTokens: response.usageMetadata?.promptTokenCount ?? 0,
        outputTokens: response.usageMetadata?.candidatesTokenCount ?? 0,
      },
      cached: false,
    };
  }
}
