/**
 * forge↔project contract preflight — ARTIFACTS (US-4.1 / SPEC §6): build
 * outputs must be gitignored (advisory, betterado #4a). A clause-family leaf of
 * `preflight.ts`, whose header carries the split's reasoning and the sibling map.
 */

import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { detectProjectLanguage, type ProjectLanguage } from './gate-recipes.ts';
import type { ClauseResult } from '@forge/kernel';

// ARTIFACTS (advisory): build outputs & generated files must be gitignored,
// else `git add -A` (the dev-loop autocommit safety-net + PR assembly) sweeps
// them into the PR — the betterado run committed a 35 MB renamed provider
// binary this way (#4). preflight cannot run a build, so the check is
// structural: for the detected language, does .gitignore mention ANY of the
// characteristic build-output patterns? Zero coverage ⇒ warn. Conservative:
// presence of any one hint clears it (we only flag the "no coverage at all" case).
export const BUILD_ARTIFACT_HINTS: Record<ProjectLanguage, readonly string[]> = {
  typescript: ['dist', 'build', '.tsbuildinfo', 'coverage', 'out', '.next', 'lib/'],
  javascript: ['dist', 'build', 'coverage', 'out', '.next'],
  go: ['*.exe', '*.test', '*.out', 'bin/', '/bin', 'dist'], // Go binaries vary; any binary-ish ignore counts
  python: ['__pycache__', '.pyc', 'dist', 'build', '.egg-info', '.coverage', '.pytest_cache'],
  rust: ['target'],
  unknown: [],
};

// W7-FIX-B-PROJ (review F4): the generic, language-agnostic build-output
// globs the onboarding scaffold writes into a freshly-created repo's
// .gitignore (`scaffoldContractArtifacts`, apps/forge/bridge-studio-writes.ts). At
// birth the project dir may be empty, so no language is detectable — this is
// the deps + common-build-output cover set, kept HERE, beside
// BUILD_ARTIFACT_HINTS, so the scaffold and the ARTIFACTS advisory (+ its
// `fixBuildArtifacts` auto-fix) evolve in one file and never drift apart: a
// scaffolded project must not warn on ARTIFACTS for a shape this list was
// meant to cover. Each entry is a dir glob; 'dist'/'build'/'out'/'coverage'
// substring-match the typescript/javascript/python hint rows above
// (node_modules/ is dependency hygiene, not a build-output hint).
export const SCAFFOLD_BUILD_OUTPUT_IGNORES: readonly string[] = [
  'node_modules/',
  'dist/',
  'build/',
  'out/',
  'coverage/',
];

// --- ARTIFACTS: build-output ignore coverage (ADVISORY, betterado #4a) ---

function checkBuildArtifacts(dir: string): ClauseResult {
  const base = {
    clause: 'ARTIFACTS' as const,
    title: 'Build artifacts gitignored (no stray outputs in the PR)',
    hard: false,
  };
  const lang = detectProjectLanguage(dir);
  const hints = BUILD_ARTIFACT_HINTS[lang];
  if (lang === 'unknown' || hints.length === 0) {
    return { ...base, pass: true, detail: 'no language-specific build-output check (unknown project shape)' };
  }
  const giPath = join(dir, '.gitignore');
  if (!existsSync(giPath)) {
    // C2 already hard-fails on a missing .gitignore; don't double-report.
    return { ...base, pass: true, detail: 'no .gitignore (already flagged by C2)' };
  }
  const gi = readFileSync(giPath, 'utf8').toLowerCase();
  const covered = hints.some((h) => gi.includes(h.toLowerCase()));
  if (covered) {
    return { ...base, pass: true, detail: `.gitignore covers ${lang} build outputs` };
  }
  return {
    ...base,
    pass: false,
    detail:
      `.gitignore has NONE of the characteristic ${lang} build-output patterns (${hints.join(', ')}). ` +
      `A compiled binary / dist / coverage left un-ignored will be swept into the PR by \`git add -A\` ` +
      `(betterado committed a 35 MB binary this way). Advisory — add the build-output ignores for this project.`,
  };
}

export { checkBuildArtifacts };
