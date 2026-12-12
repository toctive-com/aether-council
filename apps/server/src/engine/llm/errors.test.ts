import { describe, expect, it } from 'vitest';
import {
  describeLlmFailure,
  isUnsupportedParametersError,
  redactSecrets,
  summarizeLlmFailure,
} from './errors.js';
import { LlmError } from './types.js';

/** The shape provider SDK errors have: a class name, an HTTP status and a message. */
const apiError = (status: number, message: string, name = 'APIError') =>
  Object.assign(new Error(message), { name, status });

const NO_ENDPOINTS = apiError(
  404,
  '404 No endpoints found that can handle the requested parameters.',
  'NotFoundError',
);

describe('LLM failure summaries', () => {
  it('reads the class name, HTTP status and message of an SDK error', () => {
    expect(summarizeLlmFailure(NO_ENDPOINTS)).toEqual({
      name: 'NotFoundError',
      status: 404,
      code: null,
      message: '404 No endpoints found that can handle the requested parameters.',
    });
  });

  it('includes the code of an LlmError and tolerates non-Error values', () => {
    expect(summarizeLlmFailure(new LlmError('REFUSAL', 'declined'))).toMatchObject({
      name: 'LlmError',
      code: 'REFUSAL',
      status: null,
    });
    expect(summarizeLlmFailure('boom')).toEqual({
      name: 'string',
      status: null,
      code: null,
      message: 'boom',
    });
  });

  it('keeps the message to one clipped line', () => {
    const { message } = summarizeLlmFailure(new Error(`line one\n\nline two ${'x'.repeat(500)}`));
    expect(message.startsWith('line one line two')).toBe(true);
    expect(message).toHaveLength(300);
    expect(message.endsWith('…')).toBe(true);
  });

  it('redacts key-like tokens', () => {
    expect(
      redactSecrets('401 Incorrect API key sk-or-v1-abcdef123456 and Bearer abcdefghijkl'),
    ).toBe('401 Incorrect API key [redacted] and [redacted]');
    expect(redactSecrets('key AIzaSyA1234567890abcdefghijklmn')).toBe('key [redacted]');
  });

  it('describes a failure on one line with provider, model, status and code', () => {
    expect(
      describeLlmFailure(
        'Assistant model call',
        { provider: 'openrouter', model: 'a/b' },
        NO_ENDPOINTS,
      ),
    ).toBe(
      'Assistant model call failed (openrouter/a/b): NotFoundError status 404: 404 No endpoints found that can handle the requested parameters.',
    );
    expect(
      describeLlmFailure('X', { provider: 'p', model: 'm' }, new LlmError('TRUNCATED', 'cut')),
    ).toBe('X failed (p/m): LlmError TRUNCATED: cut');
  });

  it("recognises OpenRouter's 404 for parameters no endpoint supports", () => {
    expect(isUnsupportedParametersError(NO_ENDPOINTS)).toBe(true);
    expect(isUnsupportedParametersError(apiError(404, 'Model not found'))).toBe(false);
    expect(isUnsupportedParametersError(apiError(500, 'No endpoints found'))).toBe(false);
    expect(isUnsupportedParametersError(new Error('No endpoints found'))).toBe(false);
  });
});
