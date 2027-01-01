/**
 * W8-B6 — the ENUMERATION ratchet, plus the end-to-end plumbing pin through
 * the real `runAgent` dispatch.
 *
 * ## Why a structural test exists at all
 *
 * `forge-vvp` asserted, twice, that `packages/agents/run-agent.ts` was "the sole
 * dispatch entrypoint", and prescribed a fix confined to it. Derived by
 * execution it is one of SEVEN production sites that hand-build a claude SDK
 * options bag; there is no shared options builder. Wiring one of seven would
 * have left the architect, the developer loop, brain-fix, preflight-fix,
 * release-finalize, demo-builder, project-brain-builder, instructions-creator,
 * completeness-critic and every interactive session kind hook-blind — while
 * `/hooks` kept reporting them "carried by".
 *
 * A fix is only complete if an EIGHTH site cannot be added hook-blind. That is
 * what the first suite below enforces, in the style of
 * `packages/agents/tests/contract/pinned-sdk-query.enforce.test.ts`: because that test already
 * forbids importing the SDK's `query` anywhere except `pinned-sdk-query.ts`,
 * every real spawn site either imports `pinnedSdkQuery`/`pinnedStreamQuery` as
 * a VALUE, or reaches the SDK indirectly by building a Ralph iteration with
 * `createClaudeAgent(...)` (`packages/agents/ralph/claude-agent.ts`, which holds
 * the pinned query itself and forwards `opts.hooks`). So "imports the pinned
 * query as a value, OR calls createClaudeAgent(, OR value-imports
 * createClaudeAgent" is a sound over-approximation of "can spawn" (W8-C4
 * widened this from the pinned-import-only shape, which was blind to a site
 * that spawns through a factory and never names the SDK module specifier; the
 * import rule is there because the call rule reads the literal name, and an
 * import renamed with `as`, or the factory bound to another name, is then
 * called under a name the call rule never sees), and every such file must either
 * wire hook dispatch — in REAL code, evaluated with comments and string
 * literals stripped, not merely a comment naming the same symbols (this
 * codebase's convention is dense cross-referencing prose that does exactly
 * that) — or carry a named, reasoned exemption.
 *
 * ## What this file does NOT prove
 *
 * That a hook process really runs is pinned in
 * `packages/agents/tests/unit/hook-dispatch.test.ts`, by a real `bash` spawn writing a
 * side-effect file. Stated explicitly so plumbing coverage is never mistaken
 * for execution coverage.
 *
 * Also: `stripComments` (below), which the ratchet uses to evaluate `WIRED`,
 * `FACTORY_CALL` and `FACTORY_VALUE_IMPORT` against real code, is a lexer for
 * `//`/`/* … *\/` comments, quoted strings and template literals (including
 * comments inside a `${…}` substitution, which IS a code context — W8-F5
 * review) — not a full TS tokenizer. It does not special-case regex literals;
 * a `/pattern/` containing a comment-shaped run of characters could be
 * mis-split, which can only ERASE real code on that line (a false OFFENDER —
 * fail-closed noise), never fabricate wiring. No spawn-capable file in this
 * codebase currently has that shape on a line naming `sdkHooksForAgent`,
 * `SdkHooksOption`, or `createClaudeAgent`.
 */

import { describe, it, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync, mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { join, relative } from 'node:path';
import { tmpdir } from 'node:os';

import { runAgent } from '../../run-agent.ts';
import { FORGE_ROOT } from '../../studio/derive.ts';
import { loadAgentDefinition } from '../../studio/agent-registry.ts';
import type { AgentDefinition } from '@forge/contracts';
import type { StreamQueryFn } from '../../pinned-sdk-query.ts';

// ---------------------------------------------------------------------------
// 1 — the ratchet
// ---------------------------------------------------------------------------

/** Roots scanned for spawn sites. `cli/` imports `isSafeRunId` from run-agent
 *  but never the pinned query as a value, so it holds no spawn site. */
// `orchestrator/` left this list when M6-C emptied the tree (the exit row:
// orchestrator, cli, loops and forge-ui hold zero tracked files). It is not
// tolerated-if-missing on purpose — these scanners `readdirSync` each name and
// a missing one THROWS, which is the loud failure
// `packages/agents/tests/regression/anchor-depth.test.ts` exists to keep. A dead
// name in this list is therefore a break, not a no-op, and the fix is to remove
// the name rather than to soften the read.
const SCAN_ROOTS = ['packages', 'apps/forge'];

/**
 * Files that import the pinned SDK query as a VALUE yet legitimately do not
 * wire hook dispatch. Every row states WHY, and the reason must be a
 * structural fact — never "it seemed fine".
 */
const HOOK_DISPATCH_EXEMPT: Record<string, string> = {
  'packages/stations/phases/project-manager.ts':
    'imports pinnedStreamQuery only to DEFAULT options.queryFn; its actual spawn goes through runAgent(def, …) (:248), which builds the bag from the same derived spec.',
};

/** Any of these means the file participates in hook dispatch.
 *
 *  `hooksSpreadForAgent` (`packages/sessions/kinds/kind-turn.ts`) is admitted
 *  because its ENTIRE body is `sdkHooksForAgent` plus the conditional spread
 *  every spawn site owes — five sites held a copy of that conditional, two as a
 *  nine-line IIFE, and a sixth divergent copy is exactly what this ratchet
 *  cannot see (bead `forge-8vfn.7.6.17`). Naming the helper IS wiring hook
 *  dispatch; a spawn-capable file naming NEITHER symbol is still an offender,
 *  and the comment-only kill-test below still holds for both. */
const WIRED = /sdkHooksForAgent|SdkHooksOption|hooksSpreadForAgent/;

/** A VALUE import of the pinned query (a `type`-only import cannot spawn). */
const VALUE_IMPORT = /import\s*\{[^}]*\bpinned(?:SdkQuery|StreamQuery)\b[^}]*\}\s*from/;

/**
 * A value CALL of `createClaudeAgent(` — not its `function createClaudeAgent(`
 * definition in `packages/agents/ralph/claude-agent.ts`. Deliberately evaluated
 * against COMMENT-STRIPPED source (see `stripComments`) so a docstring mention,
 * or a call site merely described in a comment, is never mistaken for a real
 * spawn site (W8-C4, the same failure mode `WIRED` had). The returned
 * invocation's only exit is the pinned query, so any real call of the factory
 * is a sound enough signal on its own.
 */
const FACTORY_CALL = /(?<!function\s)\bcreateClaudeAgent\s*\(/;

/**
 * A VALUE import of `createClaudeAgent` (a `type`-only import cannot spawn).
 * `FACTORY_CALL` keys on the literal call text, so on its own it is blind to
 * `import { createClaudeAgent as mk } …; mk({})(…)` and to
 * `const f = createClaudeAgent; f({})(…)`: both spawn, neither writes
 * `createClaudeAgent(`. The factory is exported from the package door
 * (`packages/agents/index.ts`), so any package may hold that shape. Keying on
 * the import closes it the way `VALUE_IMPORT` does for the pinned query: a
 * file that can name the factory as a value can spawn, whatever it calls it.
 * Evaluated against comment-stripped source, like `FACTORY_CALL`.
 */
const FACTORY_VALUE_IMPORT = /import\s*(?!type\b)\{[^}]*\bcreateClaudeAgent\b[^}]*\}\s*from/;

/**
 * Strips `//` line comments and `/* … *\/` block comments from TS source,
 * respecting single/double/template string boundaries (including escaped
 * quotes) so a comment-shaped sequence inside a string literal is never
 * treated as a comment start. See the file header for what this deliberately
 * does not cover (regex literals).
 */
function stripComments(src: string): string {
  let out = '';
  let i = 0;
  const n = src.length;
  // Mode stack. A backtick pushes `tpl`; a `${` INSIDE a template pushes `code`
  // back on (with its own brace depth) because a substitution is a real code
  // context — W8-F5 adversarial review found that treating a template literal
  // as opaque let `\`x: ${/* sdkHooksForAgent TODO */ p}\`` survive stripping
  // and read as WIRING: the exact fail-open this ratchet exists to close,
  // relocated one syntax level down.
  const stack: Array<'code' | 'tpl'> = ['code'];
  const braceDepth: number[] = [0];
  while (i < n) {
    if (stack[stack.length - 1] === 'code') {
      if (src.slice(i, i + 2) === '//') {
        while (i < n && src.charAt(i) !== '\n') i++;
        continue;
      }
      if (src.slice(i, i + 2) === '/*') {
        const end = src.indexOf('*/', i + 2);
        i = end === -1 ? n : end + 2;
        continue;
      }
      const ch = src.charAt(i);
      if (ch === '`') {
        out += ch;
        i++;
        stack.push('tpl');
        continue;
      }
      if (ch === '"' || ch === "'") {
        out += ch;
        i++;
        while (i < n && src.charAt(i) !== ch) {
          if (src.charAt(i) === '\\' && i + 1 < n) {
            out += src.slice(i, i + 2);
            i += 2;
            continue;
          }
          out += src.charAt(i);
          i++;
        }
        if (i < n) {
          out += src.charAt(i);
          i++;
        }
        continue;
      }
      if (ch === '{') braceDepth[braceDepth.length - 1]! += 1;
      if (ch === '}') {
        if (braceDepth[braceDepth.length - 1] === 0 && stack.length > 1 && stack[stack.length - 2] === 'tpl') {
          // closing a `${…}` hole — hand control back to the template literal
          out += ch;
          i++;
          stack.pop();
          braceDepth.pop();
          continue;
        }
        if (braceDepth[braceDepth.length - 1]! > 0) braceDepth[braceDepth.length - 1]! -= 1;
      }
      out += ch;
      i++;
      continue;
    }
    // template-literal mode: copy through, but a `${` opens a code context
    const ch = src.charAt(i);
    if (ch === '\\' && i + 1 < n) {
      out += src.slice(i, i + 2);
      i += 2;
      continue;
    }
    if (ch === '`') {
      out += ch;
      i++;
      stack.pop();
      continue;
    }
    if (src.slice(i, i + 2) === '${') {
      out += '${';
      i += 2;
      stack.push('code');
      braceDepth.push(0);
      continue;
    }
    out += ch;
    i++;
  }
  return out;
}

function listTsFiles(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name.startsWith('.')) continue;
    const full = join(dir, entry.name);
    if (entry.isDirectory()) listTsFiles(full, out);
    else if (entry.name.endsWith('.ts') && !entry.name.endsWith('.test.ts')) out.push(full);
  }
  return out;
}

/** `listTsFiles`'s complement: the TEST files, for locating a guard by its own
 *  content rather than by a path that every carve invalidates (§15.93). */
function listTestFiles(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name.startsWith('.')) continue;
    const full = join(dir, entry.name);
    if (entry.isDirectory()) listTestFiles(full, out);
    else if (entry.name.endsWith('.test.ts')) out.push(full);
  }
  return out;
}

/**
 * Enumerates spawn-capable files under `root` (default the real forge
 * install). Parameterised by root so the W8-C4 pins below can drive it over a
 * scratch tree (a mkdtemp fixture) instead of ever writing inside the repo.
 * A scratch fixture may populate only one of `SCAN_ROOTS` — missing roots are
 * skipped rather than treated as an error.
 */
function spawnCapableFiles(root: string = FORGE_ROOT): string[] {
  const found: string[] = [];
  for (const scanRoot of SCAN_ROOTS) {
    const dir = join(root, scanRoot);
    if (!existsSync(dir)) continue;
    for (const file of listTsFiles(dir)) {
      const rel = relative(root, file);
      const src = readFileSync(file, 'utf8');
      // Strip the `type`-only variant so `import type { StreamQueryFn }` and
      // `import { pinnedSdkQuery … }` are not conflated.
      const typeOnlyPinnedImport = /import\s+type\s*\{[^}]*\bpinned/.test(src) && !VALUE_IMPORT.test(src);
      if (VALUE_IMPORT.test(src) && !typeOnlyPinnedImport) {
        found.push(rel);
        continue;
      }
      const code = stripComments(src);
      if (FACTORY_CALL.test(code) || FACTORY_VALUE_IMPORT.test(code)) found.push(rel);
    }
  }
  return found.sort();
}

/**
 * The hook-blind offenders in `root`: spawn-capable files that carry no
 * named exemption and whose comment-stripped source never mentions the
 * wiring symbols in real code.
 */
function offendersIn(root: string): string[] {
  const offenders: string[] = [];
  for (const rel of spawnCapableFiles(root)) {
    if (rel in HOOK_DISPATCH_EXEMPT) continue;
    if (WIRED.test(stripComments(readFileSync(join(root, rel), 'utf8')))) continue;
    offenders.push(rel);
  }
  return offenders;
}

describe('hook dispatch covers every spawn site (the enumeration ratchet)', () => {
  it('every file that can spawn either wires hook dispatch or carries a named exemption (kills: adding an eighth spawn site hook-blind — the exact shape forge-vvp prescribed)', () => {
    const offenders = offendersIn(FORGE_ROOT);
    assert.deepEqual(
      offenders,
      [],
      `these files import the pinned SDK query as a value, call createClaudeAgent( or ` +
        `import createClaudeAgent as a value (so they can spawn) but never reach ` +
        `orchestrator/studio/hook-dispatch.ts in real code (a comment ` +
        `naming the wiring symbols does not count). Wire sdkHooksForAgent into the options bag, or add a ` +
        `reasoned row to HOOK_DISPATCH_EXEMPT:\n  ${offenders.join('\n  ')}`,
    );
  });

  it('the ratchet actually sees the spawn sites — it is not vacuously green on an empty scan', () => {
    const files = spawnCapableFiles();
    // The floor moved 12 → 11 with M4 ports 5–6 (ruling 60), and the reason is
    // recorded here because a census floor that drops silently is how a
    // blinded scanner reads as progress (§15.85). brain-fix-runner.ts and
    // preflight-fix-runner.ts each held their own spawn site; both are now
    // kinds on `packages/sessions/kinds/fix-turn.ts`, which holds ONE. Two
    // names out, one in — the capability is unchanged and the named list
    // below is what actually pins that.
    // 11 → 9: the adapter registry is deleted. Its two files (the claude shim
    // and the table that keyed it) were both exempt rows that only delegated to
    // `createClaudeAgent` and the pinned query; neither held a spawn site of
    // its own, and every file that reached the SDK through them is still named
    // below.
    assert.ok(
      files.length >= 9,
      `expected the scan to find the known spawn-capable files; found ${files.length}: ${files.join(', ')}`,
    );
    for (const known of [
      'packages/agents/run-agent.ts',
      // M4 ruling 60: the four ported kinds no longer value-import the pinned
      // query — the shared driver does, for all of them, and wires the hooks
      // there so a kind cannot spawn hook-blind. The census follows the
      // capability rather than shrinking by one file per port (§15.70).
      'packages/sessions/kinds/kind-turn.ts',
      // M4 ports 5–6 (ruling 60): brain-fix and preflight-fix were the last
      // two bespoke runners and each value-imported the pinned query itself.
      // They are now kinds on the session-LESS `kinds/fix-turn.ts` driver,
      // which holds the single spawn site and wires the hooks for both — so
      // the census loses two names and gains one. That is consolidation, not
      // a shrink: the same rule this block already records for kind-turn.ts.
      'packages/sessions/kinds/fix-turn.ts',
      'packages/stations/phases/release-finalize.ts',
      'packages/stations/phases/developer-loop.ts',
      'packages/agents/ralph/claude-agent.ts',
    ]) {
      assert.ok(files.includes(known), `the scan must see ${known}`);
    }
  });

  it('every exemption still names a file that exists and still imports the pinned query — a stale exemption is a hole', () => {
    const files = new Set(spawnCapableFiles());
    for (const rel of Object.keys(HOOK_DISPATCH_EXEMPT)) {
      assert.ok(files.has(rel), `stale exemption: ${rel} no longer imports the pinned SDK query as a value — delete the row`);
      assert.ok(HOOK_DISPATCH_EXEMPT[rel]!.length > 40, `exemption for ${rel} must state a real structural reason`);
    }
  });

  it('the ratchet\'s own premise holds: exactly one file may import the SDK query directly, and it is the pinned seam', () => {
    // This suite over-approximates "can spawn" as "imports pinnedSdkQuery/
    // pinnedStreamQuery as a value". That is only sound while
    // pinned-sdk-query.enforce.test.ts still forbids every OTHER file from
    // importing the SDK's `query` as a value — otherwise a new site could
    // spawn without ever touching the seam this scan keys on. Assert the
    // premise rather than assume it.
    // The lock is located by CONTENT, never by a hardcoded path. §15.93: a
    // guard self-test that names a production path is coupled to every carve,
    // and this assertion proved it — the exit-row-6 re-bucket moved the lock
    // into `tests/contract/` and this line went ENOENT. Failing loudly was the
    // good outcome; re-pointing it at the new path would only re-arm the same
    // trap for the next move. Finding it by its own defining symbol also says
    // something the path never did: that there is EXACTLY ONE such lock. Two
    // would mean the premise is being asserted twice and could drift; zero
    // means it is gone, which is the thing this check exists to notice.
    // Keyed on the DEFINING form, not the bare token — the first version of
    // this check searched for the token and counted TWO locks, because the
    // second one was this file, quoting the token in order to look for it. A
    // scanner satisfied by the scanner is the §15.39 shape one door along, and
    // it inverted the result: the check passed when the lock was renamed away
    // and failed while it was present. The regex's own source text does not
    // match the regex, so this file cannot find itself.
    const DEFINES_LOCK = /const\s+WRAPPER_RELATIVE_PATH\s*=/;
    const locks = listTestFiles(join(FORGE_ROOT, 'packages/agents')).filter((f) =>
      DEFINES_LOCK.test(readFileSync(f, 'utf8')),
    );
    assert.equal(
      locks.length,
      1,
      `the structural lock this ratchet depends on must still exist, exactly once — found ${locks.length}: ${locks.map((f) => relative(FORGE_ROOT, f)).join(', ') || '(none)'}`,
    );
    const direct: string[] = [];
    for (const root of SCAN_ROOTS) {
      for (const file of listTsFiles(join(FORGE_ROOT, root))) {
        const rel = relative(FORGE_ROOT, file);
        if (rel === 'packages/agents/pinned-sdk-query.ts') continue;
        if (/import\s*\{[^}]*\bquery\b[^}]*\}\s*from\s*'@anthropic-ai\/claude-agent-sdk'/.test(readFileSync(file, 'utf8'))) {
          direct.push(rel);
        }
      }
    }
    assert.deepEqual(direct, [], 'a file bypassing the pinned seam would also bypass this hook-dispatch ratchet');
  });

  it('the two interactive-session spawn shapes both forward the bag (they are the sites nine agents reach the SDK through)', () => {
    const src = readFileSync(join(FORGE_ROOT, 'packages/sessions/interactive-session.ts'), 'utf8');
    const forwards = src.match(/\.\.\.\(args\.hooks !== undefined \? \{ hooks: args\.hooks \} : \{\}\)/g) ?? [];
    assert.equal(forwards.length, 2, 'runStructuredTurn AND runAgentTurn must each spread the hooks bag into their options');
  });
});

// ---------------------------------------------------------------------------
// 1b — W8-C4: the ratchet must also see a site that spawns through the
// createClaudeAgent factory, and must not be fooled by comment-only wiring.
// Driven over scratch roots (mkdtemp fixtures, cleaned up by the `after()`
// hook in section 2 below) so no fixture is ever written inside the repo.
// ---------------------------------------------------------------------------

describe('the ratchet widens to createClaudeAgent spawn sites and ignores comment-only wiring (W8-C4)', () => {
  it('a file that spawns only through createClaudeAgent(...), with no hook wiring, IS an offender (kills: spawnCapableFiles blind to the factory — an eighth site could add itself hook-blind without ever importing the pinned query)', () => {
    const root = tmp('w8c4-factory-');
    mkdirSync(join(root, 'apps', 'forge'), { recursive: true });
    writeFileSync(
      join(root, 'apps', 'forge', 'factory-spawn-site.ts'),
      [
        "import { createClaudeAgent } from '@forge/agents';",
        '',
        'export async function spawnViaFactory(promptPath: string) {',
        '  const agent = createClaudeAgent({});',
        '  return agent({ promptPath } as never);',
        '}',
        '',
      ].join('\n'),
      'utf8',
    );
    assert.deepEqual(
      offendersIn(root),
      ['apps/forge/factory-spawn-site.ts'],
      'a createClaudeAgent(...) spawn site with no sdkHooksForAgent/SdkHooksOption anywhere must be flagged',
    );
  });

  it('the same createClaudeAgent spawn site, WITH sdkHooksForAgent actually placed in the options bag, is NOT an offender (the swap-the-fix twin of the previous pin)', () => {
    const root = tmp('w8c4-factory-wired-');
    mkdirSync(join(root, 'apps', 'forge'), { recursive: true });
    writeFileSync(
      join(root, 'apps', 'forge', 'factory-spawn-site.ts'),
      [
        "import { createClaudeAgent } from '@forge/agents';",
        "import { sdkHooksForAgent } from '@forge/agents/studio/hook-dispatch.ts';",
        '',
        'export async function spawnViaFactory(promptPath: string) {',
        "  const hooks = sdkHooksForAgent({ skill: 'x' } as never);",
        '  const agent = createClaudeAgent({ hooks });',
        '  return agent({ promptPath } as never);',
        '}',
        '',
      ].join('\n'),
      'utf8',
    );
    assert.deepEqual(offendersIn(root), [], 'wiring sdkHooksForAgent into the bag must clear the offender flag');
  });

  it('a file that imports createClaudeAgent under another name and calls it through a second binding, with no hook wiring, IS an offender (kills: an enumeration that only reads the literal call text createClaudeAgent( — an aliased import spawns without ever writing it)', () => {
    const root = tmp('c20-factory-alias-');
    mkdirSync(join(root, 'apps', 'forge'), { recursive: true });
    const site = join(root, 'apps', 'forge', 'aliased-factory-site.ts');
    writeFileSync(
      site,
      [
        "import { createClaudeAgent as mk } from '@forge/agents';",
        '',
        'const f = mk;',
        'export const spawnBlind = (p: string) => f({})({ promptPath: p } as never);',
        '',
      ].join('\n'),
      'utf8',
    );
    assert.equal(
      FACTORY_CALL.test(stripComments(readFileSync(site, 'utf8'))),
      false,
      'the fixture must not contain the literal call text, or this test would pass on the call rule alone',
    );
    assert.deepEqual(
      offendersIn(root),
      ['apps/forge/aliased-factory-site.ts'],
      'a value import of createClaudeAgent can spawn under any name and must be enumerated',
    );
  });

  it('the same aliased createClaudeAgent site, WITH sdkHooksForAgent placed in the options bag, is NOT an offender (swap-the-fix twin)', () => {
    const root = tmp('c20-factory-alias-wired-');
    mkdirSync(join(root, 'apps', 'forge'), { recursive: true });
    writeFileSync(
      join(root, 'apps', 'forge', 'aliased-factory-site.ts'),
      [
        "import { createClaudeAgent as mk } from '@forge/agents';",
        "import { sdkHooksForAgent } from '@forge/agents/studio/hook-dispatch.ts';",
        '',
        'const f = mk;',
        'export const spawnWired = (p: string, def: unknown) =>',
        '  f({ hooks: sdkHooksForAgent(def as never) })({ promptPath: p } as never);',
        '',
      ].join('\n'),
      'utf8',
    );
    assert.deepEqual(offendersIn(root), [], 'a wired aliased-factory site is not an offender');
  });

  it('a type-only import of createClaudeAgent itself does NOT make a file spawn-capable — only a value import does (no over-fire)', () => {
    const root = tmp('c20-factory-type-');
    mkdirSync(join(root, 'apps', 'forge'), { recursive: true });
    writeFileSync(
      join(root, 'apps', 'forge', 'factory-type-only.ts'),
      [
        "import type { createClaudeAgent } from '@forge/agents';",
        '',
        'export type Factory = typeof createClaudeAgent;',
        '',
      ].join('\n'),
      'utf8',
    );
    assert.deepEqual(spawnCapableFiles(root), [], 'a type-only import of the factory cannot spawn');
  });

  it('a pinned-query spawn site whose ONLY mention of sdkHooksForAgent/SdkHooksOption is inside comments IS an offender (kills: WIRED matching raw comment text instead of wired code)', () => {
    const root = tmp('w8c4-comment-');
    mkdirSync(join(root, 'apps', 'forge'), { recursive: true });
    writeFileSync(
      join(root, 'apps', 'forge', 'comment-only-wiring.ts'),
      [
        "import { pinnedSdkQuery } from '../../../pinned-sdk-query.ts';",
        '',
        '// TODO: wire sdkHooksForAgent into the options bag below.',
        '/* SdkHooksOption belongs here once this lands. */',
        'export function spawnDirect(p: string) {',
        '  return pinnedSdkQuery({ prompt: p, options: {} } as never);',
        '}',
        '',
      ].join('\n'),
      'utf8',
    );
    assert.deepEqual(
      offendersIn(root),
      ['apps/forge/comment-only-wiring.ts'],
      'a comment-only mention of the wiring symbols must not count as wired',
    );
  });

  it('the same file with the wiring symbol actually in code (not a comment) is NOT an offender', () => {
    const root = tmp('w8c4-real-wiring-');
    mkdirSync(join(root, 'apps', 'forge'), { recursive: true });
    writeFileSync(
      join(root, 'apps', 'forge', 'real-wiring.ts'),
      [
        "import { pinnedSdkQuery } from '../../../pinned-sdk-query.ts';",
        "import { sdkHooksForAgent } from '@forge/agents/studio/hook-dispatch.ts';",
        '',
        'export function spawnDirect(p: string) {',
        "  const hooks = sdkHooksForAgent({ skill: 'x' } as never);",
        '  return pinnedSdkQuery({ prompt: p, options: { hooks } } as never);',
        '}',
        '',
      ].join('\n'),
      'utf8',
    );
    assert.deepEqual(offendersIn(root), [], 'real code wiring must clear the offender flag');
  });

  it('a type-only import of the factory options (plus a comment naming createClaudeAgent() does NOT make a file spawn-capable (no over-fire)', () => {
    const root = tmp('w8c4-type-only-');
    mkdirSync(join(root, 'apps', 'forge'), { recursive: true });
    writeFileSync(
      join(root, 'apps', 'forge', 'type-only.ts'),
      [
        '/**',
        ' * Real callers reach the SDK via `createClaudeAgent(opts)`; this',
        ' * file only names the TYPE and holds no spawn site.',
        ' */',
        "import type { ClaudeAgentOptions } from '@forge/agents';",
        '',
        'export function describeOptions(o: ClaudeAgentOptions): string {',
        "  return o.model ?? 'default';",
        '}',
        '',
      ].join('\n'),
      'utf8',
    );
    assert.deepEqual(
      spawnCapableFiles(root),
      [],
      'a type-only import (and a comment mentioning createClaudeAgent() must not be enumerated as spawn-capable',
    );
  });

  it('a comment nested inside a template-literal ${} hole does NOT count as wiring (kills: a comment stripper that treats a template literal as opaque — the fail-open shape this ratchet exists to close, relocated into a substitution, found by adversarial review)', () => {
    const root = tmp('w8f5-tpl-hole-');
    mkdirSync(join(root, 'apps', 'forge'), { recursive: true });
    writeFileSync(
      join(root, 'apps', 'forge', 'tpl-hole-site.ts'),
      [
        "import { pinnedStreamQuery } from '../../pinned-sdk-query.ts';",
        '',
        'export async function spawn(p: string) {',
        '  const label = `run: ${/* sdkHooksForAgent still TODO, not wired */ p}`;',
        '  return pinnedStreamQuery({ prompt: label, options: {} } as never);',
        '}',
        '',
      ].join('\n'),
      'utf8',
    );
    assert.deepEqual(
      offendersIn(root),
      ['apps/forge/tpl-hole-site.ts'],
      'a ${} hole is a CODE context — a comment inside it is still a comment, not wiring',
    );
  });

});

// ---------------------------------------------------------------------------
// 2 — end-to-end plumbing through the REAL runAgent dispatch
// ---------------------------------------------------------------------------

const createdDirs: string[] = [];
after(() => {
  for (const dir of createdDirs) rmSync(dir, { recursive: true, force: true });
});

function tmp(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  createdDirs.push(dir);
  return dir;
}

/**
 * A real `AgentDefinition` loaded from a SKILL.md written outside the install
 * root. `runAgent` derives its spec via `deriveAgentSpec(relative(FORGE_ROOT,
 * def.path))` and `sdkHooksForAgent` resolves the same string back against
 * `FORGE_ROOT`, so an out-of-tree fixture round-trips without the test writing
 * a single byte inside the repo. Hook ids still resolve against the REAL
 * `studio/hooks/`, which is what makes the OOTB binding below meaningful.
 */
function fixtureAgent(slug: string, hooks: string[]): AgentDefinition {
  const dir = join(tmp('hook-e2e-'), 'skills', slug);
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    join(dir, 'SKILL.md'),
    [
      '---',
      `name: ${slug}`,
      `description: W8-B6 end-to-end dispatch fixture (${slug}).`,
      'phase: reflection',
      'surface: unattended',
      'library: false',
      'purpose: Fixture.',
      'composition:',
      '  skills: []',
      '  tools: []',
      '  mcps: []',
      '  guards: []',
      `  hooks: [${hooks.join(', ')}]`,
      'runtime:',
      '  strategy: fixed',
      '  model: claude-haiku-4-5-20251001',
      "  loopStrategy: 'one-shot'",
      'interactivity: Fully autonomous.',
      'allowed-tools: [Read]',
      'disallowed-tools: [Bash]',
      'budgets: {}',
      '---',
      '',
      `# ${slug}`,
      '',
      'Fixture.',
      '',
    ].join('\n'),
    'utf8',
  );
  return loadAgentDefinition(join(dir, 'SKILL.md'));
}

/** Captures the options bag `runAgent` hands the SDK, then ends the stream. */
function capturingQuery(sink: { options?: Record<string, unknown> }): StreamQueryFn {
  return ({ options }) => {
    sink.options = options;
    return (async function* () {
      yield { type: 'result', subtype: 'success', total_cost_usd: 0, duration_ms: 1, usage: {} };
    })();
  };
}

async function optionsFor(def: AgentDefinition): Promise<Record<string, unknown>> {
  const sink: { options?: Record<string, unknown> } = {};
  await runAgent(def, {
    runId: 'w8b6-e2e',
    workdir: tmp('hook-e2e-wd-'),
    prompt: 'noop',
    lifecycle: 'caller',
    logsRoot: tmp('hook-e2e-logs-'),
    queryFn: capturingQuery(sink),
  });
  assert.ok(sink.options, 'the fake query must have been called');
  return sink.options!;
}

describe('runAgent reaches the SDK options bag with the bound hooks (end-to-end plumbing)', () => {
  it('an agent binding a REAL library hook lands it under its declared lifecycle event — EXCEPT SessionEnd, which forge-8vfn.8.1.7 now dispatches itself rather than handing to the SDK (kills: HEAD, where no hooks key ever reached any spawn; also kills a SessionEnd registration handed to the SDK, which a headless query() can never fire)', async () => {
    // post-merge-brain-ingest is an OOTB package under studio/hooks/, declared
    // `on: SessionEnd`; pre-pr-security-review is the OTHER OOTB package,
    // declared `on: PreToolUse`. Deliberately NOT approved here: this pin is
    // about the plumbing reaching (or, for SessionEnd, deliberately NOT
    // reaching) the SDK options bag — approving a package in the real install
    // to satisfy a test would be the "guard widened to fit the fixture" shape.
    const options = await optionsFor(fixtureAgent('w8b6-bound-fixture', ['post-merge-brain-ingest', 'pre-pr-security-review']));
    const hooks = options['hooks'] as Record<string, Array<{ hooks: unknown[] }>> | undefined;
    assert.ok(hooks, 'runAgent must pass a hooks option for an agent that binds a non-SessionEnd hook');
    assert.deepEqual(
      Object.keys(hooks),
      ['PreToolUse'],
      'SessionEnd must NEVER reach the SDK options bag for a headless one-shot spawn (forge-8vfn.8.1.7): the SDK ExitReasons are all interactive teardown actions a query() call never performs, so a SessionEnd registration here would be permanently dead; PreToolUse (tool-scoped) still lands under its own declared event exactly as before',
    );
    assert.equal(hooks['PreToolUse']!.length, 1);
    assert.equal(hooks['PreToolUse']![0]!.hooks.length, 1);
    assert.equal(typeof hooks['PreToolUse']![0]!.hooks[0], 'function');
  });

  it('an agent binding nothing produces NO hooks key at all — the shape every shipped agent spawns with (kills: an always-on key, which would diff every golden spawn-capture fixture)', async () => {
    const options = await optionsFor(fixtureAgent('w8b6-unbound-fixture', []));
    assert.equal('hooks' in options, false);
  });

  it('no agent in the shipped roster binds a hook, so no shipped spawn shape changed', () => {
    const skillsDir = join(FORGE_ROOT, 'skills');
    const binders: string[] = [];
    for (const entry of readdirSync(skillsDir, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const md = join(skillsDir, entry.name, 'SKILL.md');
      let def: AgentDefinition;
      try {
        def = loadAgentDefinition(md);
      } catch {
        continue;
      }
      if (def.composition.hooks.length > 0) binders.push(`${entry.name}: ${def.composition.hooks.join(', ')}`);
    }
    // Deliberately-green gap pin. EXPIRY CONDITION, stated as required: the
    // moment forge ships an agent with a bound hook, this must be replaced by a
    // spawn-capture fixture update showing the new bag — not deleted.
    assert.deepEqual(binders, [], 'a shipped agent now binds a hook; update the golden spawn-capture fixtures deliberately');
  });
});
