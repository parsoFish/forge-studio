'use client';

/** The definition as Save sends it, printed as is: `buildAgentPreviewModel`'s
 *  output and no field list of its own. JSON, which is also YAML. */
export function YamlPreview({ definition }: { definition: Record<string, unknown> }) {
  return (
    <div className="preview-panel panel" style={{ margin: '12px 12px 0', borderRadius: 'var(--radius)' }} data-component="yaml-preview">
      <div className="panel-head">
        <span>Definition Preview</span>
        <span className="spacer" />
        <span className="badge badge-dim" style={{ fontSize: 9.5 }}>JSON</span>
      </div>
      <div className="preview-block" style={{ margin: 0, border: 'none', borderRadius: '0 0 var(--radius) var(--radius)' }}>
        <pre id="yaml-preview" aria-label="Live agent definition">{JSON.stringify(definition, null, 2)}</pre>
      </div>
    </div>
  );
}
