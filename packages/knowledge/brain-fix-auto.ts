/**
 * Deterministic AUTO-tier lint fixers — the real work behind the guided
 * lint-resolution UI's "Apply N auto-fixes" button (and the long-dead
 * `brain lint --fix` stub).
 *
 * Every fixer is SURGICAL + idempotent: it clears one finding-kind without
 * destroying curated content (category indexes carry hand-authored sub-headings
 * + descriptions, so we insert/dedupe a single link line rather than regenerate).
 * No LLM, no prompts — safe to run from the bridge. Fixers that would move files
 * (`category.mis-routed`) are gated on a clean git worktree.
 *
 * Handled kinds: frontmatter.date-order, frontmatter.missing-date,
 * index.missing, index.not-listed, index.duplicate, orphan, category.mis-routed.
 */

import { existsSync, readFileSync, writeFileSync, statSync } from 'node:fs';
import { join, basename, relative, resolve } from 'node:path';
import { execFileSync } from 'node:child_process';

import matter from 'gray-matter';
import type { Finding } from './brain-lint.ts';
import { parseThemeFile } from './theme-frontmatter.ts';
// The ONE category tables (SPEC §4 routing) — this file used to carry its
// own copy, byte-identical to these; no second copy of a routing table.
// slugsInIndexBody: same reason — this file used to carry its own copy of
// the exact regex scan `readIndexEntries` already does.
import { CATEGORY_TO_INDEX_FILE, CATEGORY_TO_BRAIN_SUBDIR, slugsInIndexBody } from './brain-lint-checks-filing.ts';

const AUTO_LINK_HEADING = '### Auto-linked (re-file under a curated heading when convenient)';

export type AutoFixResult = {
  applied: Array<{ kind: string; file: string; detail: string }>;
  skipped: Array<{ kind: string; file: string; reason: string }>;
};

type ParsedTheme = { data: Record<string, unknown>; content: string };

/** The SAME lenient parse the lint checks use (packages/knowledge/theme-frontmatter.ts,
 *  W7 FIX-B-KB) — a strict copy here made the fixer refuse ("theme
 *  unparseable") the very unquoted-colon theme lint had just flagged as
 *  missing its index link, so consolidate could never clear the finding. */
function parseTheme(file: string): ParsedTheme | null {
  const parsed = parseThemeFile(file);
  return parsed ? { data: parsed.data as Record<string, unknown>, content: parsed.content } : null;
}

/** True when the git worktree at forgeRoot has no staged/unstaged changes. */
function worktreeClean(forgeRoot: string): boolean {
  try {
    const out = execFileSync('git', ['-C', forgeRoot, 'status', '--porcelain'], { encoding: 'utf8' });
    return out.trim() === '';
  } catch {
    return false;
  }
}

/**
 * The category index file the CHECKER for this theme's LOCATION actually
 * reads — fixer/checker symmetry (W7 FIX-B-KB). Forge sub-wiki themes
 * (brain/cycles, brain/forge-dev) route by category, exactly as the
 * full-scope `checkIndexSync` does (a mis-categorized forge theme is
 * `fixMisRouted`'s job, not this one's). EVERY other location — a project
 * brain at brain/projects/<id>/, a top-level scratch/flow/band KB at
 * brain/<id>/ — keeps its category indexes IN ITS OWN TREE
 * (`lintThemeFiles`' per-KB branch + `checkProjectBrainIndexes`), so the
 * fixer must write there. The old derivation used the global category map
 * unconditionally, which appended a scratch KB's link into the REAL
 * brain/cycles/patterns.md (a dangling `./themes/<slug>.md` reference into
 * Brain 2) while the KB's own finding never cleared.
 *
 * Returns null for a theme outside brain/ entirely — never write anywhere.
 */
function categoryIndexPathFor(forgeRoot: string, themeFile: string, category: string): string | null {
  const file = CATEGORY_TO_INDEX_FILE[category];
  if (!file) return null;
  const brainRoot = join(forgeRoot, 'brain');
  const rel = relative(brainRoot, themeFile).replace(/\\/g, '/');
  if (rel.startsWith('..')) return null;
  const parts = rel.split('/').filter(Boolean);
  const top = parts[0] ?? '';
  if (top === 'cycles' || top === 'forge-dev') {
    const sub = CATEGORY_TO_BRAIN_SUBDIR[category];
    return sub ? join(brainRoot, sub, file) : null;
  }
  if (top === 'projects') return parts.length >= 2 ? join(brainRoot, 'projects', parts[1], file) : null;
  return top ? join(brainRoot, top, file) : null;
}

/** The canonical link line for a theme in its category index. */
function linkLine(slug: string, description: string): string {
  const desc = description.replace(/\s+/g, ' ').trim();
  return desc ? `- [\`${slug}\`](./themes/${slug}.md) — ${desc}` : `- [\`${slug}\`](./themes/${slug}.md)`;
}

/**
 * Idempotently append a theme's link line to a category index file, given the
 * EXACT index file path (rather than deriving it from `category` via
 * `categoryIndexPath`/`CATEGORY_TO_BRAIN_SUBDIR`, which only covers the
 * top-level cycles/forge-dev brains). `applyDeterministicConsolidateFixes`
 * below is its caller: it reads the exact path straight out of a
 * `checkProjectBrainIndexes` finding's own message for a project brain under
 * `brain/projects/<id>/`, and applies the SAME deterministic, no-LLM repair
 * this file's own `ensureLinked` uses for the top-level brains.
 */
export function ensureLinkedAt(indexPath: string, themeFile: string): { ok: boolean; detail: string } {
  const parsed = parseTheme(themeFile);
  if (!parsed) return { ok: false, detail: 'theme unparseable' };
  if (!existsSync(indexPath)) return { ok: false, detail: `category index not found: ${indexPath}` };
  const slug = basename(themeFile, '.md');
  const body = readFileSync(indexPath, 'utf8');
  if (slugsInIndexBody(body).includes(slug)) return { ok: true, detail: 'already linked' };
  const line = linkLine(slug, String(parsed.data.description ?? ''));
  let next: string;
  if (body.includes(AUTO_LINK_HEADING)) {
    next = body.replace(AUTO_LINK_HEADING, `${AUTO_LINK_HEADING}\n\n${line}`);
  } else {
    next = `${body.replace(/\n+$/, '')}\n\n${AUTO_LINK_HEADING}\n\n${line}\n`;
  }
  writeFileSync(indexPath, next);
  return { ok: true, detail: `linked into ${indexPath}` };
}

export type AgentFinding = Finding & { check: string; kind: string };

/**
 * Best-effort extraction of the target index-file path a
 * `checkProjectBrainIndexes` finding's message embeds (e.g. "not listed in
 * project category index: brain/projects/<id>/patterns.md") — the file the
 * FIX actually writes, which is NOT `f.file` (that's the unrelated theme
 * file the finding is keyed by). Falls back to the finding's own `file` when
 * no index path is embedded.
 */
function notListedTargetFile(forgeRoot: string, f: AgentFinding): string {
  const m = /category index:\s*(\S+)\s*$/.exec(f.message);
  return m ? resolve(forgeRoot, m[1]) : f.file;
}

/**
 * True for the ONE `checkProjectBrainIndexes` message shape with a fully
 * deterministic repair — "not listed in project category index" — where the
 * finding's own message names the EXACT index file to append into, and the
 * theme's link line is a pure function of its own frontmatter (no judgment
 * call). The sibling "category index missing" (would need a whole new file
 * authored) and "listed N times" (needs a keep/drop decision) message shapes
 * stay agent-tier — this deterministic path only ever claims the shape it can
 * prove is safe.
 */
export function isDeterministicNotListedFinding(f: AgentFinding): boolean {
  return f.check === 'checkProjectBrainIndexes' && /not listed in project category index:/.test(f.message);
}

/**
 * Resolve every deterministically-repairable finding IN-PROCESS — zero child
 * spawns, zero SDK turns — through `ensureLinkedAt` above. The maintenance
 * route's `op=index` is the caller. Returns the findings this pass could NOT
 * resolve.
 */
export function applyDeterministicConsolidateFixes(
  forgeRoot: string,
  findings: readonly AgentFinding[],
): AgentFinding[] {
  const residual: AgentFinding[] = [];
  for (const f of findings) {
    if (!isDeterministicNotListedFinding(f)) { residual.push(f); continue; }
    const result = ensureLinkedAt(notListedTargetFile(forgeRoot, f), f.file);
    // A failed deterministic attempt (unparseable theme, missing index file,
    // …) is reported as unresolved rather than silently dropped.
    if (!result.ok) residual.push(f);
  }
  return residual;
}

/**
 * Create the category index a theme belongs to, when the KB has none.
 *
 * Bead `forge-8vfn.7.6.9`, measured live in S6 run 4: a freshly SEEDED knowledge
 * base has theme pages and NO index files at all — the project-brain agent
 * writes themes and nothing writes the index they belong to. `ensureLinked`
 * could link a theme INTO an index and could not CREATE one, so every seeded KB
 * was born permanently unhealthy and "Drain to green" stopped at no-progress on
 * its first round with findings the auto tier could report and never clear.
 *
 * The stub is deliberately minimal and matches the shape the shipped indexes
 * already have — a title, one line saying what the file is, and the `## Theme
 * pages` heading `ensureLinkedAt` appends beneath. Curation is a human's; having
 * somewhere to link is not.
 */
function createCategoryIndex(indexPath: string, category: string): void {
  // No mkdir: `categoryIndexPathFor` only ever returns a path whose PARENT
  // already holds the theme that asked for it (`brain/<kb>/`, `brain/cycles/`,
  // `brain/projects/<name>/`), so the directory exists by construction and
  // creating it would add a request-reachable `mkdirSync` sink for nothing.
  writeFileSync(
    indexPath,
    `# ${category.charAt(0).toUpperCase()}${category.slice(1)} index\n\n` +
      `> Category index. Lists the theme pages in this knowledge base with \`category: ${category}\`.\n\n` +
      '## Theme pages\n',
  );
}

/**
 * Insert the theme's link line into its category index exactly once
 * (idempotent), creating the index when the KB has none. Exported so the
 * project-brain commit (`project-brain-build.ts`) files the themes it copies
 * through this one writer instead of a second copy of the convention.
 */
export function ensureLinked(forgeRoot: string, themeFile: string): { ok: boolean; detail: string } {
  const parsed = parseTheme(themeFile);
  if (!parsed) return { ok: false, detail: 'theme unparseable' };
  const category = String(parsed.data.category ?? '');
  const indexPath = categoryIndexPathFor(forgeRoot, themeFile, category);
  // A category this brain has no FILE for is created; a category the map does
  // not know at all is still refused — an unknown category is a theme defect,
  // not a missing index.
  if (!indexPath) return { ok: false, detail: `no category index for "${category}"` };
  if (!existsSync(indexPath)) createCategoryIndex(indexPath, category);
  const r = ensureLinkedAt(indexPath, themeFile);
  if (!r.ok || r.detail === 'already linked') return r;
  return { ok: true, detail: `linked into ${relative(forgeRoot, indexPath)}` };
}

/** Remove duplicate link lines for a slug in its category index, keeping the first. */
function dedupeLinks(forgeRoot: string, themeFile: string): { ok: boolean; detail: string } {
  const parsed = parseTheme(themeFile);
  if (!parsed) return { ok: false, detail: 'theme unparseable' };
  const indexPath = categoryIndexPathFor(forgeRoot, themeFile, String(parsed.data.category ?? ''));
  if (!indexPath || !existsSync(indexPath)) return { ok: false, detail: 'no category index' };
  const slug = basename(themeFile, '.md');
  const needle = `themes/${slug}.md`;
  const lines = readFileSync(indexPath, 'utf8').split('\n');
  let seen = false;
  const kept = lines.filter((l) => {
    if (l.includes(needle)) {
      if (seen) return false;
      seen = true;
    }
    return true;
  });
  if (kept.length === lines.length) return { ok: true, detail: 'no duplicates' };
  writeFileSync(indexPath, kept.join('\n'));
  return { ok: true, detail: `deduped in ${relative(forgeRoot, indexPath)}` };
}

/** Clamp/stamp the theme's frontmatter dates from file mtime. */
function fixDates(themeFile: string, kind: string): { ok: boolean; detail: string } {
  const raw = (() => { try { return readFileSync(themeFile, 'utf8'); } catch { return null; } })();
  if (raw === null) return { ok: false, detail: 'unreadable' };
  // `{}` — no-cache parse; see parseTheme above (W7 FIX-B-KB). Extra
  // load-bearing here: a poisoned cache hit would hand back `content`
  // STILL CARRYING the frontmatter block, and matter.stringify below would
  // then write a second frontmatter block on top of it.
  let parsed;
  try { parsed = matter(raw, {}); } catch { return { ok: false, detail: 'unparseable frontmatter — agent-tier' }; }
  const data = parsed.data as Record<string, unknown>;
  let mtimeIso: string;
  try { mtimeIso = new Date(statSync(themeFile).mtimeMs).toISOString(); } catch { mtimeIso = new Date(0).toISOString(); }

  if (kind === 'frontmatter.missing-date') {
    if (!data.created_at) data.created_at = mtimeIso;
    if (!data.updated_at) data.updated_at = String(data.created_at ?? mtimeIso);
  } else {
    // date-order: clamp updated_at up to created_at (the later of the two is the truth).
    const c = new Date(String(data.created_at)).getTime();
    const u = new Date(String(data.updated_at)).getTime();
    if (!Number.isNaN(c) && !Number.isNaN(u) && c > u) data.updated_at = String(data.created_at);
  }
  writeFileSync(themeFile, matter.stringify(parsed.content, data));
  return { ok: true, detail: `dates fixed (${kind})` };
}

/** git mv a mis-routed theme into the sub-wiki its category belongs to + relink. */
function fixMisRouted(forgeRoot: string, themeFile: string): { ok: boolean; detail: string } {
  if (!worktreeClean(forgeRoot)) {
    return { ok: false, detail: 'git worktree not clean — commit/stash first (file move gated for safety)' };
  }
  const parsed = parseTheme(themeFile);
  if (!parsed) return { ok: false, detail: 'unparseable' };
  const category = String(parsed.data.category ?? '');
  const expectedSub = CATEGORY_TO_BRAIN_SUBDIR[category];
  if (!expectedSub) return { ok: false, detail: `no routing for "${category}"` };
  const dest = join(forgeRoot, 'brain', expectedSub, 'themes', basename(themeFile));
  if (existsSync(dest)) return { ok: false, detail: 'destination already exists' };
  try {
    execFileSync('git', ['-C', forgeRoot, 'mv', relative(forgeRoot, themeFile), relative(forgeRoot, dest)], { encoding: 'utf8' });
  } catch (err) {
    return { ok: false, detail: `git mv failed: ${err instanceof Error ? err.message : String(err)}` };
  }
  ensureLinked(forgeRoot, dest);
  return { ok: true, detail: `moved to brain/${expectedSub}/themes/` };
}

/**
 * Apply every AUTO-tier fix for the given findings. Idempotent: a second run
 * produces no changes. Non-auto findings are ignored. Returns what changed +
 * what was skipped (e.g. a mis-route blocked by a dirty worktree).
 */
export function applyAutoFixes(forgeRoot: string, findings: Finding[]): AutoFixResult {
  const applied: AutoFixResult['applied'] = [];
  const skipped: AutoFixResult['skipped'] = [];
  for (const f of findings) {
    if (f.resolution !== 'auto') continue;
    const kind = f.kind ?? 'unknown';
    let r: { ok: boolean; detail: string };
    switch (kind) {
      case 'index.missing':
      case 'index.not-listed':
      case 'orphan':
        r = ensureLinked(forgeRoot, f.file); break;
      case 'index.duplicate':
        r = dedupeLinks(forgeRoot, f.file); break;
      case 'frontmatter.date-order':
      case 'frontmatter.missing-date':
        r = fixDates(f.file, kind); break;
      case 'category.mis-routed':
        r = fixMisRouted(forgeRoot, f.file); break;
      default:
        r = { ok: false, detail: `no auto-fixer for kind "${kind}"` };
    }
    if (r.ok) applied.push({ kind, file: f.file, detail: r.detail });
    else skipped.push({ kind, file: f.file, reason: r.detail });
  }
  return { applied, skipped };
}
