/** The assistant's mark: a spark over a speech bubble. Decorative. */
export function AssistantIcon({ className = 'size-4' }: { className?: string }) {
  return (
    <svg
      aria-hidden
      viewBox="0 0 20 20"
      className={className}
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M4 4.5h8.5a2 2 0 0 1 2 2V11a2 2 0 0 1-2 2H8.5L5 16v-3H4a2 2 0 0 1-2-2V6.5a2 2 0 0 1 2-2Z" />
      <path d="M15.5 1.5v3M14 3h3" />
      <path d="M17.5 6.5v2M16.5 7.5h2" />
    </svg>
  );
}
