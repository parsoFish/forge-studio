/**
 * RunLog — the one log renderer. Every surface that shows a run's events maps
 * them with `../../lib/run-log-line.ts` and renders them here: the standalone
 * run view, a flow run's node detail, the phase drawer, and (inside `LiveLog`)
 * the flow monitor, a session, an agent run and a knowledge drain.
 *
 * `data-log-line="true"` is an explicit STRING value (not a bare/boolean
 * attribute), matching this codebase's established convention for every
 * other such flag (e.g. RunPanel.tsx's `data-run-dispatchable="true"`).
 */

import type { RunLogLine } from '@/lib/run-log-line';

type Props = {
  lines: RunLogLine[];
};

function clock(at: string | undefined): string | null {
  const date = new Date(at ?? '');
  return Number.isNaN(date.getTime()) ? null : date.toTimeString().slice(0, 8);
}

export function RunLog({ lines }: Props) {
  return (
    <div data-component="run-log" style={{ fontFamily: 'var(--font-mono)', fontSize: 12, lineHeight: 1.7 }}>
      {lines.length === 0 ? (
        <div data-component="run-log-empty" className="muted" style={{ fontStyle: 'italic', fontSize: 12 }}>
          No log lines yet.
        </div>
      ) : (
        lines.map((line, i) => (
          <div key={i} data-log-line="true" data-log-kind={line.kind} style={{ display: 'flex', gap: 8 }}>
            {clock(line.at) && <span style={{ color: 'var(--faint)', flexShrink: 0 }}>{clock(line.at)}</span>}
            <span data-log-kind-badge style={{ color: 'var(--faint)', flexShrink: 0, textTransform: 'uppercase', fontSize: 10 }}>
              {line.kind}
            </span>
            <span style={{ color: line.eventType === 'error' ? 'var(--red)' : 'var(--dim)', whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>{line.text}</span>
          </div>
        ))
      )}
    </div>
  );
}
