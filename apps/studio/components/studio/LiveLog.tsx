'use client';

/**
 * LiveLog — `RunLog` while something is running: titled, bounded in height and
 * scrolled to the newest line. The height lives here and not in `RunLog`,
 * which the run view and the run detail contain their own way. It sits in the
 * page, so it never covers a control.
 */

import { useEffect, useRef } from 'react';
import { RunLog } from '@/components/studio/RunLog';
import type { RunLogLine } from '@/lib/run-log-line';

type Props = {
  label: string;
  lines: RunLogLine[];
  /** Real spend only; omitted renders no figure. */
  costUsd?: number;
};

export function LiveLog({ label, lines, costUsd }: Props): JSX.Element {
  const boxRef = useRef<HTMLDivElement>(null);
  const newest = lines[lines.length - 1];
  useEffect(() => {
    if (boxRef.current) boxRef.current.scrollTop = boxRef.current.scrollHeight;
  }, [lines.length, newest?.at, newest?.text]);

  return (
    <div style={{ marginTop: 12 }}>
      <div style={{ display: 'flex', gap: 8, fontFamily: 'var(--font-mono)', fontSize: 11, color: 'var(--faint)' }}>
        <span style={{ flex: 1 }}>{label}</span>
        {costUsd !== undefined && <span>${costUsd.toFixed(2)}</span>}
      </div>
      <div ref={boxRef} style={{ maxHeight: 'var(--pane-md)', overflowY: 'auto' }}>
        <RunLog lines={lines} />
      </div>
    </div>
  );
}
