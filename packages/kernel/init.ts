/**
 * First-run scaffolding (J1), run by the `forge studio` preflight.
 *
 * Brings a fresh checkout to a runnable state without the operator having to
 * know forge's internal layout: writes a minimal `forge.config.json` if absent
 * and materialises the `_queue/` + `_worktrees/` + `_logs/` layout (idempotent —
 * the repo ships these via .gitkeep, but a relocated/cleaned tree may not have
 * them).
 *
 * `layoutDirs` and `defaultConfigJson` are pure; `ensureLayoutDirs` and
 * `ensureDefaultConfig` (forge-8vfn.6.11.46) do the I/O for each half
 * separately, so a caller can ask for scaffolding without ever writing operator
 * config as a side effect.
 */

import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

/** The six queue states (mirrors packages/flows/queue.ts getPaths). */
export const QUEUE_SUBDIRS = ['pending', 'in-flight', 'ready-for-review', 'merged', 'done', 'failed'] as const;

/**
 * The absolute directory set the `forge studio` preflight ensures exists,
 * given a forge root. Pure — the I/O caller maps over this.
 */
export function layoutDirs(forgeRoot: string): string[] {
  const root = resolve(forgeRoot);
  const queue = join(root, '_queue');
  return [
    queue,
    ...QUEUE_SUBDIRS.map((s) => join(queue, s)),
    join(root, '_worktrees'),
    join(root, '_logs'),
    // SEC-02: `defaultConfigJson` has always named `projectsDir: './projects'`,
    // but scaffolding never created it. That latent gap became load-bearing once
    // manifest path fields are containment-checked against `<root>/projects`:
    // a containment root that does not exist fails CLOSED, so a fresh install
    // without this directory would refuse every manifest carrying a
    // `project_repo_path`.
    join(root, 'projects'),
  ];
}

/** The minimal, comment-free config a fresh install gets. Pure. */
export function defaultConfigJson(): string {
  return (
    JSON.stringify(
      {
        projectsDir: './projects',
        scheduler: { maxConcurrentInitiatives: 2 },
        notify: { desktop: true, webhook_url: null },
      },
      null,
      2,
    ) + '\n'
  );
}

export type LayoutDirsResult = {
  /** Dirs newly created this run. */
  created: string[];
  /** Dirs already present (skipped). */
  skipped: string[];
};

export type ConfigResult = {
  /** Absolute path to forge.config.json. */
  path: string;
  /** True when this call wrote the file (it was absent). */
  written: boolean;
};

/**
 * Materialise the queue/log/worktrees/projects directories only — never
 * touches forge.config.json (forge-8vfn.6.11.46: a caller that only needs
 * scaffolding must not be able to write operator config as a side effect).
 * Idempotent. Cheap enough to run on every `forge studio` launch as a
 * preflight.
 */
export function ensureLayoutDirs(forgeRoot: string): LayoutDirsResult {
  const created: string[] = [];
  const skipped: string[] = [];

  for (const dir of layoutDirs(forgeRoot)) {
    if (existsSync(dir)) {
      skipped.push(dir);
    } else {
      mkdirSync(dir, { recursive: true });
      created.push(dir);
    }
  }

  return { created, skipped };
}

/**
 * Write the default forge.config.json when the tree has none. Idempotent —
 * an existing config is never overwritten (forge-8vfn.6.11.46: named for
 * what it does, so a caller that writes operator config says so).
 */
export function ensureDefaultConfig(forgeRoot: string): ConfigResult {
  const path = join(resolve(forgeRoot), 'forge.config.json');
  if (existsSync(path)) {
    return { path, written: false };
  }
  writeFileSync(path, defaultConfigJson(), 'utf8');
  return { path, written: true };
}
