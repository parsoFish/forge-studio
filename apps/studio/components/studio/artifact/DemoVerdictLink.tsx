import Link from 'next/link';

import { inferArtifactMode } from '@/lib/artifact-mode';
import type { Run } from '@/lib/studio-client';

/** The demo page is read-only: while its run awaits a verdict, this is the way to the page that takes it. */
export function DemoVerdictLink({ run }: { run: Run | null }): JSX.Element | null {
  if (!run || inferArtifactMode('verdict', run) !== 'gate') return null;
  return (
    <Link
      href={`/artifact?run=${encodeURIComponent(run.id)}&type=verdict&mode=gate`}
      data-action="open-verdict"
      style={{ display: 'inline-block', marginBottom: 'var(--space-4)', fontSize: 'var(--text-base)', color: 'var(--ember)' }}
    >
      This run is waiting for your verdict — decide it on the verdict page →
    </Link>
  );
}
