'use client';

import type { Catalog, CatalogItem, AgentRuntime } from '@/lib/studio-client';

// ---------------------------------------------------------------------------
// RuntimePicker — strategy toggle, model chips, loop strategy
// ---------------------------------------------------------------------------

type Props = {
  runtime: AgentRuntime;
  catalog: Catalog;
  onRuntimeChange: (runtime: AgentRuntime) => void;
};

function formatCost(m: CatalogItem): string {
  const costIn = m.costIn as number | undefined;
  const costOut = m.costOut as number | undefined;
  if (costIn === 0 && costOut === 0) return 'local';
  if (costIn == null || costOut == null) return '';
  return `$${costIn}/$${costOut} per Mtok`;
}

export function RuntimePicker({
  runtime,
  catalog,
  onRuntimeChange,
}: Props) {
  const isRange = runtime.strategy === 'range';
  const models = catalog.models ?? [];

  // computed model count for data-attr
  const modelCount = isRange
    ? runtime.range.length
    : (runtime.model ? 1 : 0);

  function setStrategy(strategy: 'fixed' | 'range') {
    if (runtime.strategy === strategy) return;
    onRuntimeChange({ ...runtime, strategy });
  }

  function toggleModel(modelId: string) {
    if (isRange) {
      const range = runtime.range.includes(modelId)
        ? runtime.range.filter((id) => id !== modelId)
        : [...runtime.range, modelId];
      onRuntimeChange({ ...runtime, range });
    } else {
      const model = runtime.model === modelId ? null : modelId;
      onRuntimeChange({ ...runtime, model });
    }
  }

  return (
    <div
      className="field-group"
      data-section="runtime"
      data-component="runtime-picker"
      data-strategy={runtime.strategy}
      data-model-count={modelCount}
    >
      {/* Section header */}
      <div className="runtime-section-header">
        <label className="field-label" style={{ margin: 0 }}>Runtime</label>
        <span className="runtime-section-caption">
          the models this agent runs on and how it iterates
        </span>
      </div>

      {/* Strategy segmented control */}
      <div style={{ marginBottom: 14 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 4 }}>
          <div className="field-label" style={{ margin: 0 }}>Model Strategy</div>
          <div className="seg-control">
            {/* W7-B5 (agents-17): ONE convention for active state — the
                loop-strategy segments already expose data-active; these now
                match instead of encoding selection in a CSS class only. */}
            <button
              className={`seg-btn${!isRange ? ' active' : ''}`}
              data-strategy="fixed"
              id="seg-fixed"
              {...(!isRange ? { 'data-active': 'true' } : {})}
              onClick={() => setStrategy('fixed')}
            >
              Fixed
            </button>
            <button
              className={`seg-btn${isRange ? ' active' : ''}`}
              data-strategy="range"
              id="seg-range"
              {...(isRange ? { 'data-active': 'true' } : {})}
              onClick={() => setStrategy('range')}
            >
              Range
            </button>
          </div>
        </div>
        {isRange && (
          <div id="strategy-caption" style={{ fontSize: 12, color: 'var(--faint)', marginBottom: 6 }}>
            the agent routes each task to the cheapest model that can do it
          </div>
        )}
        <ModelChipRow
          models={models}
          selectedIds={isRange ? runtime.range : (runtime.model ? [runtime.model] : [])}
          onToggle={toggleModel}
        />
      </div>

      {/* Dev-loop strategy (A7) — how the agent iterates. */}
      <div style={{ marginBottom: 14 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          <div className="field-label" style={{ margin: 0 }}>Loop strategy</div>
          <div className="seg-control" data-component="loop-strategy">
            {([['ralph', 'Ralph loop'], ['one-shot', 'One-shot']] as const).map(([id, label]) => {
              // R4-01-F2: loopStrategy is declared DISPATCH (SPEC §1) — show
              // only the actually-declared value; an unset field highlights
              // neither segment (no false 'ralph' default: 'ralph' is
              // lint-restricted to developer-ralph, and a misleading active
              // chip invited saves the server would 400).
              const active = runtime.loopStrategy === id;
              return (
                <button
                  key={id}
                  className={`seg-btn${active ? ' active' : ''}`}
                  data-loop-strategy={id}
                  data-action={`loop-${id}`}
                  {...(active ? { 'data-active': 'true' } : {})}
                  onClick={() => onRuntimeChange({ ...runtime, loopStrategy: id })}
                >
                  {label}
                </button>
              );
            })}
          </div>
        </div>
        <div style={{ fontSize: 11.5, color: 'var(--faint)', marginTop: 4 }}>
          Ralph = iterate write→test→review until green. One-shot = a single pass.
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// ModelChipRow
// ---------------------------------------------------------------------------

type ModelChipRowProps = {
  models: CatalogItem[];
  selectedIds: string[];
  onToggle: (id: string) => void;
};

function ModelChipRow({ models, selectedIds, onToggle }: ModelChipRowProps) {
  if (models.length === 0) {
    return (
      <div className="model-chip-row" id="model-chip-row-main">
        <span style={{ fontSize: 12, color: 'var(--faint)', fontStyle: 'italic' }}>
          No models in the catalog.
        </span>
      </div>
    );
  }
  return (
    <div className="model-chip-row" role="group" aria-label="Models">
      {models.map((m) => {
        const selected = selectedIds.includes(String(m.id));
        const tier = String(m.tier ?? 'worker');
        const cost = formatCost(m);
        return (
          <div
            key={String(m.id)}
            className={`model-chip${selected ? ' selected' : ''}`}
            data-model-id={m.id}
            data-action={`model-${m.id}`}
            // W7-B5 (agents-41): a chip is a toggleable option — checkbox
            // semantics (a Range strategy selects several at once).
            role="checkbox"
            aria-checked={selected}
            aria-label={String(m.name)}
            tabIndex={0}
            onClick={() => onToggle(String(m.id))}
            onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onToggle(String(m.id)); } }}
          >
            <span className="dot" />
            {String(m.name)}
            <span className="tier-badge" data-tier={tier}>{tier}</span>
            {cost && <span className="cost-label">{cost}</span>}
          </div>
        );
      })}
    </div>
  );
}
