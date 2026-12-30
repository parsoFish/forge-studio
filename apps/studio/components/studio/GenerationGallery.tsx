'use client';

import { generationGalleryView, preferredGenerationFor, type GenerationGalleryView, type GenerationSelection } from '@/lib/session-artifact-view';
import type { GenerationGalleryArtifact, GenerationGalleryEntry, GenerationGalleryItem } from '@/lib/session-client';
import { architectFileUrl, demoGenerationFileUrl } from '@/lib/bridge-client';
import { declarationDrivesCheckpoint } from '@forge/contracts';

// ---------------------------------------------------------------------------
// GenerationGallery — the demo-builder's accumulating generation selector
// (R4-16). Modelled on DependencyDag.tsx: presentational, driven by a view
// model — `generationGalleryView` (lib/session-artifact-view.ts) owns every
// bit of derived state.
//
// R4-16 pin 2 (Finding D) — poll-stable selection: `DemoBuilderPanel` (the
// project-page caller) refetches the session shell every 3s, so `artifact`
// arrives as a BRAND-NEW object graph each tick even when the generations
// haven't changed. This component therefore does NOT store the derived
// `GenerationGalleryView` in state, and does NOT key any effect on
// `artifact` (both of those reset on every new reference, killing the
// operator's pick within 3 seconds — the exact bug this fixes). Instead it
// derives the view fresh on every render via `generationGalleryView` looked
// up BY VALUE, never by array position.
//
// R4-16 round 2 (pin 3, Finding C, MAJOR) — the cross-session selection
// leak: a bare `useState<number | null>` survived a session SWITCH too, not
// just a poll tick — the caller swaps `sessionId` without unmounting this
// component, so a generation picked in session A silently kept rendering
// (and would be what an approve locks) once the panel moved on to session
// B. The stored selection carries the session id it was made in;
// `preferredGenerationFor` (lib/session-artifact-view.ts) only honours it
// when that id still matches the CURRENTLY-DISPLAYED `sessionId` — never
// via an artifact-identity `useEffect` (that was the earlier, now-replaced
// fix shape).
//
// **The selection is LIFTED, not owned here (bead forge-8vfn.8.3.4).**
// `selection`/`onSelect` are REQUIRED, CONTROLLED props: the session page
// (`app/sessions/[kind]/[sessionId]/page.tsx`) owns the ONE
// `GenerationSelection` `useState`. This gallery is the only control that
// sets it; `SessionInteractivePanel`'s verdict-approve — the only lock —
// reads the same value, so what is highlighted here is what an approve
// locks. `null` means "no explicit pick yet"; the view's own default
// (newest) takes over.
//
// `project`/`sessionId` are OPTIONAL: this component is reachable both from
// its historical project-page caller (retired, W6-B10) and from the generic
// `/sessions/[kind]/[sessionId]` deep-link route via `SessionArtifactPane`.
// Without them, per-item "view" links are
// not offered rather than fabricating a broken link; the selection
// tag falls back to `''` as a stable per-mount identity (a route with no
// sessionId never swaps sessions, so this never leaks anything).
// ---------------------------------------------------------------------------

export function GenerationGallery({
  artifact,
  project,
  sessionId,
  selection,
  onSelect,
}: {
  artifact: GenerationGalleryArtifact;
  project?: string;
  sessionId?: string;
  /** The ONE lifted selection (bead forge-8vfn.8.3.4) — the SAME value
   *  `SessionInteractivePanel`'s verdict-approve posts. Required: this component owns no internal fallback state any
   *  more, so a caller that forgets to wire it gets an honest `null`
   *  ("nothing picked", the pre-existing default), never a silent second
   *  source of truth. */
  selection: GenerationSelection;
  onSelect: (next: GenerationSelection) => void;
}): JSX.Element {
  // Stable per-mount identity for a caller that doesn't thread `sessionId`
  // (the deep-link session-shell route) — see the module header above.
  const effectiveSessionId = sessionId ?? '';
  const view: GenerationGalleryView = generationGalleryView(artifact, preferredGenerationFor(selection, effectiveSessionId));

  const selected = view.selectedIndex >= 0 ? view.generations[view.selectedIndex] : null;

  return (
    <div
      data-section="generation-gallery"
      data-generation-count={view.count}
      data-selected-generation={selected ? selected.number : ''}
      style={{ display: 'flex', flexDirection: 'column', gap: 12 }}
    >
      {view.isEmpty ? (
        <div data-generation-empty="true" style={{ fontSize: 12.5, color: 'var(--faint)', fontStyle: 'italic', padding: '6px 0' }}>
          {view.emptyMessage}
        </div>
      ) : (
        <>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
            {view.generations.map((g, i) => {
              const isSelected = i === view.selectedIndex;
              return (
                <button
                  key={g.number}
                  type="button"
                  data-action="select-generation"
                  data-generation-number={g.number}
                  data-generation-selected={isSelected ? 'true' : 'false'}
                  onClick={() => onSelect({ sessionId: effectiveSessionId, number: g.number })}
                  style={{
                    fontSize: 12,
                    fontWeight: 600,
                    padding: '6px 12px',
                    borderRadius: 6,
                    border: '1px solid var(--line)',
                    background: isSelected ? 'var(--ember, #FF9E4A)' : 'var(--panel-2)',
                    color: isSelected ? '#1a1206' : 'var(--text)',
                    cursor: 'pointer',
                  }}
                >
                  Gen {g.number}
                </button>
              );
            })}
          </div>

          {selected && (
            <GenerationDetail generation={selected} project={project} sessionId={sessionId} />
          )}
        </>
      )}
    </div>
  );
}

function GenerationDetail({
  generation,
  project,
  sessionId,
}: {
  generation: GenerationGalleryEntry;
  project?: string;
  sessionId?: string;
}): JSX.Element {
  const hasFeedback = generation.feedback !== null;
  // Bead forge-mfv5.2.8 — the generation IS its declaration, judged by the
  // same rule the lock refuses on (and `deriveApproveGate` disables Approve on).
  const drive = generation.declaration === null ? null : declarationDrivesCheckpoint(generation.declaration);
  const declarationState = drive === null ? 'missing' : drive.ok ? 'drivable' : 'undrivable';

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      <div
        data-section="generation-declaration"
        data-declaration-state={declarationState}
        data-declaration-steps={generation.declaration?.length ?? 0}
        style={{ fontSize: 12.5, padding: '8px 12px', border: '1px solid var(--line)', borderRadius: 8, background: 'var(--panel)' }}
      >
        <strong style={{ color: 'var(--faint)', fontWeight: 700, textTransform: 'uppercase', fontSize: 10.5, letterSpacing: '.05em' }}>
          Demo declaration — locking writes it to .forge/project.json demoProcess
        </strong>
        {generation.declaration === null ? (
          <div style={{ marginTop: 4, color: 'var(--faint)', fontStyle: 'italic' }}>This generation carries no declaration.</div>
        ) : (
          <ol style={{ margin: '6px 0 0', paddingLeft: 18 }}>
            {generation.declaration.map((step, i) => (
              <li key={i} data-declaration-step={i} data-step-kind={step.kind} style={{ color: 'var(--text)' }}>
                <span style={{ fontFamily: 'var(--font-mono)', color: 'var(--faint)' }}>[{step.kind}{step.element ? ` · ${step.element}` : ''}]</span> {step.text}
              </li>
            ))}
          </ol>
        )}
        {drive !== null && !drive.ok && (
          <div data-declaration-refusal style={{ marginTop: 6, color: 'var(--ember)' }}>{drive.reason}</div>
        )}
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
        {generation.items.map((item) => (
          <GenerationItemCard
            key={item.path}
            item={item}
            generationNumber={generation.number}
            project={project}
            sessionId={sessionId}
          />
        ))}
      </div>

      <div
        data-section="generation-feedback"
        data-has-feedback={hasFeedback ? 'true' : 'false'}
        style={{
          fontSize: 12.5,
          color: hasFeedback ? 'var(--text)' : 'var(--faint)',
          fontStyle: hasFeedback ? 'normal' : 'italic',
          padding: '8px 12px',
          border: '1px solid var(--line)',
          borderRadius: 8,
          background: 'var(--panel)',
        }}
      >
        {hasFeedback ? (
          <>
            <strong style={{ color: 'var(--faint)', fontWeight: 700, textTransform: 'uppercase', fontSize: 10.5, letterSpacing: '.05em' }}>
              Feedback that drove this generation
            </strong>
            <div style={{ marginTop: 4 }}>{generation.feedback}</div>
          </>
        ) : (
          'No feedback — the initial brief.'
        )}
      </div>
    </div>
  );
}

/** html/markdown items are servable+renderable text; 'file' is an honest
 *  catch-all for anything else (D7: items carry metadata, never bodies) —
 *  the "view" affordance is offered only for the two kinds this route can
 *  meaningfully show inline, and only once project/sessionId are known. */
function isViewableKind(kind: GenerationGalleryItem['kind']): boolean {
  return kind === 'html' || kind === 'markdown';
}

function GenerationItemCard({
  item,
  generationNumber,
  project,
  sessionId,
}: {
  item: GenerationGalleryItem;
  generationNumber: number;
  project?: string;
  sessionId?: string;
}): JSX.Element {
  const canView = isViewableKind(item.kind) && !!project && !!sessionId;

  async function viewItem(): Promise<void> {
    if (!project || !sessionId) return;
    const abs = await architectFileUrl(demoGenerationFileUrl(project, sessionId, generationNumber, item.path));
    if (abs) window.open(abs, '_blank', 'noopener,noreferrer');
  }

  return (
    <div
      data-generation-item
      data-item-path={item.path}
      data-item-kind={item.kind}
      data-item-bytes={item.bytes}
      style={{ border: '1px solid var(--line)', borderRadius: 8, padding: '10px 12px', background: 'var(--panel)' }}
    >
      <div style={{ fontFamily: 'var(--font-mono)', fontSize: 12.5, color: 'var(--text)', wordBreak: 'break-word' }}>{item.path}</div>
      <div style={{ fontSize: 11, color: 'var(--faint)', marginTop: 2 }}>
        {item.kind} · {item.bytes} bytes
      </div>
      {canView && (
        <button
          type="button"
          data-action="view-generation-item"
          data-item-path={item.path}
          onClick={() => void viewItem()}
          style={{ marginTop: 6, fontSize: 11.5, color: 'var(--ember)', background: 'transparent', border: 'none', cursor: 'pointer', padding: 0 }}
        >
          view →
        </button>
      )}
    </div>
  );
}
