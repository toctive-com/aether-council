import { createFileRoute } from '@tanstack/react-router';
import { APP_NAME } from '@aether/shared';
import { ServerStatus } from '../ui/ServerStatus';

export const Route = createFileRoute('/')({
  component: HallPage,
});

function HallPage() {
  return (
    <main className="flex min-h-full flex-col items-center justify-center gap-6 px-4 py-16 text-center">
      <p className="text-xs font-semibold tracking-[0.2em] text-hall-muted uppercase">
        Council Hall
      </p>
      <h1 className="font-display text-4xl font-semibold tracking-tight text-balance">
        {APP_NAME}
      </h1>
      <p className="max-w-prose text-hall-muted">
        The 3D chamber, council roster and live deliberation arrive in the upcoming phases.
      </p>
      <ServerStatus />
    </main>
  );
}
