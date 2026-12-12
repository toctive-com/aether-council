/**
 * Splits spoken text into streaming chunks: each word keeps its trailing whitespace, so
 * concatenating the chunks reproduces the text exactly.
 */
export function speechChunks(text: string): string[] {
  return text.match(/\S+\s*|\s+/g) ?? [];
}
