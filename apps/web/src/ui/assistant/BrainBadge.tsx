import { DEMO_COMMANDS, DEMO_COMMAND_PLACEHOLDERS, type AssistantStatus } from '@aether/shared';
import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';

/**
 * Which brain answers. Demo mode (the rule interpreter) is a disclosure listing the commands
 * it understands; the LLM brain shows its provider and model.
 */
export function BrainBadge({ status }: { status: AssistantStatus | null }) {
  if (status === null) return null;
  if (status.brain === 'llm') {
    const label = status.model ? `${status.provider} · ${status.model}` : status.provider;
    return (
      <span
        data-testid="assistant-brain"
        data-brain="llm"
        title={label}
        className="max-w-40 truncate rounded-full border border-line px-2 py-0.5 text-[11px] text-muted"
      >
        {label}
      </span>
    );
  }
  return <DemoBadge />;
}

function DemoBadge() {
  const ref = useRef<HTMLDetailsElement>(null);
  const [open, setOpen] = useState(false);
  const listId = useId();

  // Behave like a popover: a click or focus elsewhere closes it.
  useEffect(() => {
    if (!open) return;
    const close = (event: Event) => {
      const root = ref.current;
      if (!root || (event.target instanceof Node && root.contains(event.target))) return;
      setOpen(false);
    };
    document.addEventListener('pointerdown', close);
    document.addEventListener('focusin', close);
    return () => {
      document.removeEventListener('pointerdown', close);
      document.removeEventListener('focusin', close);
    };
  }, [open]);

  // Escape closes the popover first, not the panel around it.
  const onKeyDown = (event: KeyboardEvent<HTMLDetailsElement>) => {
    if (event.key !== 'Escape' || !open) return;
    event.stopPropagation();
    setOpen(false);
    ref.current?.querySelector('summary')?.focus();
  };

  return (
    <details
      ref={ref}
      open={open}
      onToggle={(e) => setOpen(e.currentTarget.open)}
      onKeyDown={onKeyDown}
      className="relative"
      data-testid="assistant-brain"
      data-brain="rules"
    >
      <summary
        title="Show the commands demo mode understands"
        className="flex cursor-pointer list-none items-center gap-1.5 rounded-full border border-status-flagged/50 px-2 py-0.5 text-[11px] text-status-flagged hover:bg-status-flagged/10 [&::-webkit-details-marker]:hidden"
      >
        Demo mode · fixed commands
        <span
          aria-hidden
          className="flex size-3.5 items-center justify-center rounded-full border border-current text-[9px] font-bold"
        >
          ?
        </span>
      </summary>
      <div className="absolute top-full left-0 z-10 mt-1 w-72 rounded-xl border border-line bg-panel-solid p-3 text-xs shadow-lg">
        <p id={listId} className="mb-2 text-muted">
          No language model is available to you yet (add an OpenRouter key in Settings), so the
          assistant understands these commands ({DEMO_COMMAND_PLACEHOLDERS}). On a council page,
          “this council” works too.
        </p>
        <ul aria-labelledby={listId} className="flex flex-col gap-1 font-mono text-[11px] text-ink">
          {DEMO_COMMANDS.map((command) => (
            <li key={command.intent}>{command.examples.join(' · ')}</li>
          ))}
        </ul>
      </div>
    </details>
  );
}
