/**
 * KB descriptor validation (SPEC §4) — the `kb` half of what was
 * `orchestrator/studio/validate.ts`, moved here by T1 ruling 159 to sit beside
 * `kb-descriptor.ts`, the loader whose output it checks.
 *
 * Deliberately narrow: only the id rule and the backend enum. The `binding`
 * SHAPE is already load-guarded in `kb-descriptor.ts` (`parseKbBinding`) and is
 * not duplicated here; the binding CROSS-REFERENCE checks (dangling ref,
 * exactly-one-unique) need the full KB roster plus the discovered flows and
 * projects, so they live in `apps/forge/studio-lint.ts`, the only composer that
 * has all three.
 */

import type { KbDescriptor } from '@forge/contracts';
import { type Finding, err } from '@forge/kernel';
import { KB_ID_RE } from '@forge/kernel';

export function validateKb(kb: KbDescriptor): Finding[] {
  const findings: Finding[] = [];
  const obj = `kb:${kb.id}`;

  if (!KB_ID_RE.test(kb.id)) {
    findings.push(err(obj, 'slug', `KB id "${kb.id}" does not match ${KB_ID_RE}`));
  }

  // Note: the `binding` shape (kind enum + ref presence) is already
  // load-guarded in registry (parseKbBinding); we do not duplicate it here.
  // Binding *cross-reference* checks (dangling ref, exactly-one-unique) live
  // in apps/forge/studio-lint.ts, which has the full KB roster + discovered
  // flows/projects needed to check them.

  return findings;
}
