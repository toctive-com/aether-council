import { z } from 'zod';
import { LlmError } from './types.js';

/**
 * JSON Schema for a zod schema, in the subset providers accept for structured output:
 * no `$schema` key, strict objects only (the zod schemas use `z.strictObject`).
 */
export function jsonSchemaFor(schema: z.ZodType): Record<string, unknown> {
  const { $schema: _ignored, ...json } = z.toJSONSchema(schema, {
    target: 'draft-2020-12',
  }) as Record<string, unknown>;
  return json;
}

/**
 * Pulls a JSON object out of model text. Structured output usually returns bare JSON, but
 * some OpenAI-compatible servers wrap it in prose or ```json fences; this tolerates both.
 */
export function extractJson(text: string): unknown {
  const trimmed = text.trim();
  try {
    return JSON.parse(trimmed);
  } catch {
    // fall through to the tolerant paths
  }
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(trimmed);
  if (fenced?.[1]) {
    try {
      return JSON.parse(fenced[1].trim());
    } catch {
      // fall through
    }
  }
  const start = trimmed.indexOf('{');
  const end = trimmed.lastIndexOf('}');
  if (start !== -1 && end > start) {
    try {
      return JSON.parse(trimmed.slice(start, end + 1));
    } catch {
      // fall through
    }
  }
  throw new LlmError('INVALID_OUTPUT', 'The reply did not contain a JSON object');
}

/** Parses and validates; throws INVALID_OUTPUT with a short, model-readable reason. */
export function parseStructured<S extends z.ZodType>(text: string, schema: S): z.infer<S> {
  const value = extractJson(text);
  const result = schema.safeParse(value);
  if (result.success) return result.data;
  const reason = result.error.issues
    .slice(0, 5)
    .map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`)
    .join('; ');
  throw new LlmError('INVALID_OUTPUT', `The reply did not match the schema: ${reason}`);
}
