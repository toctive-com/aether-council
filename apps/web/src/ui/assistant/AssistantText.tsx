import type { ReactNode } from 'react';

const BULLET = /^\s*[•\-*]\s+/;

/**
 * An assistant reply as plain text: paragraphs per line, and runs of "• " lines as a real
 * list. Nothing is interpreted as markup.
 */
export function AssistantText({ text }: { text: string }) {
  const blocks: ReactNode[] = [];
  let bullets: string[] = [];
  const flush = () => {
    if (bullets.length === 0) return;
    const items = bullets;
    blocks.push(
      <ul key={`ul-${blocks.length}`} className="flex flex-col gap-0.5">
        {items.map((item, i) => (
          <li key={i} className="flex gap-1.5">
            <span aria-hidden className="text-faint">
              •
            </span>
            <span className="min-w-0">{item}</span>
          </li>
        ))}
      </ul>,
    );
    bullets = [];
  };
  for (const line of text.split('\n')) {
    if (BULLET.test(line)) {
      bullets.push(line.replace(BULLET, ''));
      continue;
    }
    flush();
    if (line.trim() !== '') blocks.push(<p key={`p-${blocks.length}`}>{line}</p>);
  }
  flush();
  return <div className="flex flex-col gap-1.5 break-words">{blocks}</div>;
}
