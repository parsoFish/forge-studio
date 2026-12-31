import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { SESSION_STAGES, SESSION_ARTIFACT_KINDS, sessionArtifactKindState, loadSessionKinds, type SessionKindDescriptor } from '../../studio/session-kinds.ts';
import { validateSessionKinds } from '../../studio/session-kinds-validate.ts';

import { baseDescriptor, byId, makeForgeRoot, writeAgentSkill, writeSessionKindsYaml } from './test-fixtures/session-kinds-core.ts';

// ===========================================================================
// Vocabularies (AT-1, AT-2)
// ===========================================================================

describe('SESSION_STAGES + SESSION_ARTIFACT_KINDS — closed vocabularies', () => {
  // AT-1 UPDATED (R4-21, documented edit — T3, fulfils the RED-1a pin): the
  // frozen 6-token SESSION_STAGES vocabulary gains its FIRST-EVER extension —
  // a 7th token, 'authoring', backing the new single-stage `authoring`
  // session kind (creation-agent). Appended at the end (it is a standalone
  // single-stage session, unrelated to the ordered onboarding sequence
  // contract→instructions→secrets→demo→roadmap→brain the other 6 tokens
  // encode).
  //
  // W6-CR-3 briefly added 'community' as a SECOND extension — an 8th token,
  // backing the `community-refresh` session kind. W8-B5b retired that kind
  // (superseded by the deterministic community refresh)
  // and 'community' had no other consumer, so the vocabulary reverts to the
  // 7-token set this test now pins.
  it('AT-1: SESSION_STAGES is exactly the 7-token ordered vocabulary (R4-21 adds "authoring"), frozen', () => {
    assert.deepEqual([...SESSION_STAGES], ['contract', 'instructions', 'secrets', 'demo', 'roadmap', 'brain', 'authoring']);
    assert.ok(
      (SESSION_STAGES as readonly string[]).includes('authoring'),
      'RED-1a: SESSION_STAGES must include the "authoring" token',
    );
    assert.ok(
      !(SESSION_STAGES as readonly string[]).includes('community'),
      'W8-B5b: SESSION_STAGES must NOT include "community" — its only consumer, community-refresh, was retired',
    );
    assert.ok(Object.isFrozen(SESSION_STAGES), 'SESSION_STAGES must be frozen — a closed vocabulary is never mutated at runtime');
  });

  it('AT-2: SESSION_ARTIFACT_KINDS carries exactly 7 live rows, in order, frozen', () => {
    const ids = SESSION_ARTIFACT_KINDS.map((k) => k.id);
    // Asserted by id and order, not by count: a count alone cannot tell
    // "cleanup-plan appended last" from "some other row added".
    assert.deepEqual(ids, ['roadmap-draft', 'markdown-draft', 'brain-structure', 'file-package', 'contract-buildout', 'generation-gallery', 'cleanup-plan']);
    const live = SESSION_ARTIFACT_KINDS.filter((k) => k.status === 'live').map((k) => k.id);
    assert.deepEqual(live, ['roadmap-draft', 'markdown-draft', 'brain-structure', 'file-package', 'contract-buildout', 'generation-gallery', 'cleanup-plan']);
    assert.ok(Object.isFrozen(SESSION_ARTIFACT_KINDS));
  });

  it('AT-3: sessionArtifactKindState is a total function — live/unknown, never throws', () => {
    assert.equal(sessionArtifactKindState('roadmap-draft'), 'live');
    assert.equal(sessionArtifactKindState('brain-structure'), 'live');
    assert.equal(sessionArtifactKindState('file-package'), 'live');
    assert.equal(sessionArtifactKindState('generation-gallery'), 'live');
    assert.equal(sessionArtifactKindState('contract-buildout'), 'live');
    assert.equal(sessionArtifactKindState('no-such-kind-at-all'), undefined, 'an unrecognised kind must resolve to undefined, never a guess and never a throw');
  });
});

// ===========================================================================
// loadSessionKinds — structural parse only (AT-4, AT-5)
// ===========================================================================

describe('loadSessionKinds — structural parse (fixture-driven)', () => {
  it('AT-4: parses a valid 3-descriptor fixture; ids unique; shape matches SessionKindDescriptor', () => {
    const root = makeForgeRoot();
    writeSessionKindsYaml(root, [
      baseDescriptor({ id: 'alpha', agent: 'alpha-agent' }),
      baseDescriptor({ id: 'beta', agent: 'beta-agent' }),
      baseDescriptor({ id: 'gamma', agent: 'gamma-agent' }),
    ]);
    const descs = loadSessionKinds(root);
    assert.equal(descs.length, 3);
    assert.deepEqual(descs.map((d) => d.id).sort(), ['alpha', 'beta', 'gamma']);
    const alpha = byId(descs, 'alpha');
    assert.equal(alpha.agent, 'alpha-agent');
    assert.equal(alpha.title, 'Fixture Kind');
    assert.deepEqual(alpha.legacyRoutes, ['/fixture/[sessionId]']);
    assert.deepEqual(alpha.stages, ['roadmap']);
    assert.equal(alpha.defaultStage, 'roadmap');
    assert.deepEqual(alpha.artifact, { kind: 'roadmap-draft', label: 'Fixture draft' });
  });

  it('AT-5: order is deterministic — a reverse-alpha fixture is returned in DECLARATION order, never silently resorted', () => {
    const root = makeForgeRoot();
    writeSessionKindsYaml(root, [
      baseDescriptor({ id: 'zzz-kind', agent: 'z-agent' }),
      baseDescriptor({ id: 'mmm-kind', agent: 'm-agent' }),
      baseDescriptor({ id: 'aaa-kind', agent: 'a-agent' }),
    ]);
    const ids = loadSessionKinds(root).map((d) => d.id);
    assert.deepEqual(ids, ['zzz-kind', 'mmm-kind', 'aaa-kind'], 'loadSessionKinds must preserve YAML declaration order, not re-sort alphabetically');
  });
});

// ===========================================================================
// validateSessionKinds — semantic errors, each its own AT (AT-6..AT-15)
// ===========================================================================

describe('validateSessionKinds — semantic errors', () => {
  it('AT-6: a stage token outside SESSION_STAGES → error naming the value and the allowed set', () => {
    const root = makeForgeRoot();
    writeAgentSkill(root, 'fixture-agent');
    writeSessionKindsYaml(root, [baseDescriptor({ stages: ['not-a-real-stage'], defaultStage: 'not-a-real-stage' })]);
    const findings = validateSessionKinds(root);
    const f = findings.find((x) => x.check === 'session-kinds/unknown-stage');
    assert.ok(f, `expected a session-kinds/unknown-stage finding, got: ${JSON.stringify(findings)}`);
    assert.equal(f!.level, 'error');
    assert.ok(f!.message.includes('not-a-real-stage'), 'message must name the offending value');
    for (const s of SESSION_STAGES) assert.ok(f!.message.includes(s), `message must name the allowed set (missing "${s}")`);
  });

  it('AT-7: defaultStage not a member of the descriptor\'s OWN stages → error naming both', () => {
    const root = makeForgeRoot();
    writeAgentSkill(root, 'fixture-agent');
    writeSessionKindsYaml(root, [baseDescriptor({ stages: ['roadmap'], defaultStage: 'brain' })]);
    const findings = validateSessionKinds(root);
    const f = findings.find((x) => x.check === 'session-kinds/default-stage-not-in-stages');
    assert.ok(f, `expected a session-kinds/default-stage-not-in-stages finding, got: ${JSON.stringify(findings)}`);
    assert.equal(f!.level, 'error');
    assert.ok(f!.message.includes('brain'), 'message must name the offending defaultStage');
    assert.ok(f!.message.includes('roadmap'), 'message must name the descriptor\'s own declared stages');
  });

  it('AT-8: an empty stages list → error', () => {
    const root = makeForgeRoot();
    writeAgentSkill(root, 'fixture-agent');
    writeSessionKindsYaml(root, [baseDescriptor({ stages: [] })]);
    const findings = validateSessionKinds(root);
    const f = findings.find((x) => x.check === 'session-kinds/empty-stages');
    assert.ok(f, `expected a session-kinds/empty-stages finding, got: ${JSON.stringify(findings)}`);
    assert.equal(f!.level, 'error');
    assert.ok(f!.message.includes('fixture-kind'), 'message must name the offending descriptor id');
  });

  it('AT-9: an artifact kind outside SESSION_ARTIFACT_KINDS entirely → error naming the value and the allowed set', () => {
    const root = makeForgeRoot();
    writeAgentSkill(root, 'fixture-agent');
    writeSessionKindsYaml(root, [baseDescriptor({ artifact: { kind: 'no-such-kind-at-all', label: 'x' } })]);
    const findings = validateSessionKinds(root);
    const f = findings.find((x) => x.check === 'session-kinds/unknown-artifact-kind');
    assert.ok(f, `expected a session-kinds/unknown-artifact-kind finding, got: ${JSON.stringify(findings)}`);
    assert.equal(f!.level, 'error');
    assert.ok(f!.message.includes('no-such-kind-at-all'));
    for (const k of SESSION_ARTIFACT_KINDS.map((x) => x.id)) assert.ok(f!.message.includes(k), `message must name the allowed set (missing "${k}")`);
  });

  // AT-10: a row in SESSION_ARTIFACT_KINDS reaches THIS validator, not only
  // the raw accessors AT-2/AT-3 cover.
  it('AT-10: file-package, a live kind, does not trip unknown-artifact-kind', () => {
    const root = makeForgeRoot();
    writeAgentSkill(root, 'fixture-agent');
    writeSessionKindsYaml(root, [baseDescriptor({ artifact: { kind: 'file-package', label: 'x' } })]);
    const findings = validateSessionKinds(root);
    assert.ok(
      !findings.some((x) => x.check === 'session-kinds/unknown-artifact-kind'),
      `file-package must resolve as a KNOWN (live) kind, never fall through to unknown-artifact-kind, got: ${JSON.stringify(findings)}`,
    );
  });

  it('AT-11: duplicate descriptor ids → error naming the id', () => {
    const root = makeForgeRoot();
    writeAgentSkill(root, 'fixture-agent');
    writeSessionKindsYaml(root, [baseDescriptor({ id: 'dupe' }), baseDescriptor({ id: 'dupe' })]);
    const findings = validateSessionKinds(root);
    const f = findings.find((x) => x.check === 'session-kinds/duplicate-id');
    assert.ok(f, `expected a session-kinds/duplicate-id finding, got: ${JSON.stringify(findings)}`);
    assert.equal(f!.level, 'error');
    assert.ok(f!.message.includes('dupe'));
  });

  it('AT-12: an agent ref that resolves to no real agent definition → error naming BOTH the offending value AND the known-agent set (strengthened — mirrors AT-6/AT-9\'s shape, a reviewer-flagged gap)', () => {
    const root = makeForgeRoot();
    writeAgentSkill(root, 'real-agent-fixture');
    writeAgentSkill(root, 'another-real-agent-fixture');
    writeSessionKindsYaml(root, [baseDescriptor({ agent: 'ghost-agent-does-not-exist' })]);
    const findings = validateSessionKinds(root);
    const f = findings.find((x) => x.check === 'session-kinds/unknown-agent');
    assert.ok(f, `expected a session-kinds/unknown-agent finding, got: ${JSON.stringify(findings)}`);
    assert.equal(f!.level, 'error');
    assert.ok(f!.message.includes('ghost-agent-does-not-exist'), 'message must name the offending agent id');
    // Strengthened: AT-6 (unknown stage) and AT-9 (unknown artifact kind)
    // both enumerate the full allowed set in their message — the unknown-agent
    // message must meet the same bar, not just name the bad value in isolation.
    assert.ok(f!.message.includes('real-agent-fixture'), `message must enumerate the known-agent set (missing "real-agent-fixture"), got: ${f!.message}`);
    assert.ok(f!.message.includes('another-real-agent-fixture'), `message must enumerate the known-agent set (missing "another-real-agent-fixture"), got: ${f!.message}`);
  });

  // forge-boqn — CHECK_UNKNOWN_AGENT only catches a retired kind re-added
  // under its OWN (now-deleted) agent id; one re-animated under a DIFFERENT,
  // still-live agent (the exact repro: `agent: creation-agent`) passed
  // clean, with the class held only by session-kinds-repo.test.ts's exact-
  // count pin — never by the operator-facing validator `forge studio lint`
  // actually calls.
  it('AT-boqn: a RETIRED session-kind id re-added under a still-live agent → error naming it retired (not caught by unknown-agent)', () => {
    const root = makeForgeRoot();
    writeAgentSkill(root, 'still-live-agent'); // the agent resolves fine — proves this is NOT an unknown-agent catch
    writeSessionKindsYaml(root, [baseDescriptor({ id: 'community-refresh', agent: 'still-live-agent' })]);
    const findings = validateSessionKinds(root);
    const f = findings.find((x) => x.check === 'session-kinds/retired-kind-id');
    assert.ok(f, `expected a session-kinds/retired-kind-id finding, got: ${JSON.stringify(findings)}`);
    assert.equal(f!.level, 'error');
    assert.equal(findings.some((x) => x.check === 'session-kinds/unknown-agent'), false, 'the agent DOES resolve — no unknown-agent finding should fire alongside it');
  });

  it('AT-13: a missing studio/session-kinds.yaml → loadSessionKinds throws; validateSessionKinds returns exactly one error finding, never a silent empty list', () => {
    const root = makeForgeRoot();
    // No studio/ dir at all — the file is entirely absent.
    assert.throws(() => loadSessionKinds(root), 'loadSessionKinds must throw on a missing file (mirrors loadFlowDefinition/loadCatalog)');
    const findings = validateSessionKinds(root);
    assert.equal(findings.length, 1, `expected exactly 1 finding on a missing file, got: ${JSON.stringify(findings)}`);
    assert.equal(findings[0].check, 'session-kinds/load-error');
    assert.equal(findings[0].level, 'error');
    assert.ok(findings[0].message.length > 0);
  });

  it('AT-14: a malformed (unparseable) session-kinds.yaml → loadSessionKinds throws; validateSessionKinds returns exactly one error finding naming the file', () => {
    const root = makeForgeRoot();
    const dir = join(root, 'studio');
    mkdirSync(dir, { recursive: true });
    const p = join(dir, 'session-kinds.yaml');
    writeFileSync(p, '- id: broken\n    this is not valid yaml: [\n', 'utf8');
    assert.throws(() => loadSessionKinds(root));
    const findings = validateSessionKinds(root);
    assert.equal(findings.length, 1, `expected exactly 1 finding on malformed YAML, got: ${JSON.stringify(findings)}`);
    assert.equal(findings[0].check, 'session-kinds/load-error');
    assert.equal(findings[0].level, 'error');
    assert.ok(findings[0].message.includes('session-kinds.yaml'), 'message must name the offending file');
  });

  it('AT-15: a descriptor id that is not a valid slug → error', () => {
    const root = makeForgeRoot();
    writeAgentSkill(root, 'fixture-agent');
    writeSessionKindsYaml(root, [baseDescriptor({ id: 'Not_A_Valid_Slug' })]);
    const findings = validateSessionKinds(root);
    const f = findings.find((x) => x.check === 'session-kinds/slug');
    assert.ok(f, `expected a session-kinds/slug finding, got: ${JSON.stringify(findings)}`);
    assert.equal(f!.level, 'error');
    assert.ok(f!.message.includes('Not_A_Valid_Slug'));
  });
});

// ===========================================================================
// Defense-in-depth — validate reads the SAME evidence load does (AT-16)
// ===========================================================================

describe('defense-in-depth — validate must not check a more permissive parse than load', () => {
  it('AT-16: loadSessionKinds ACCEPTS a descriptor with an unknown stage (structural parse is lenient); validateSessionKinds still flags the SAME value', () => {
    const root = makeForgeRoot();
    writeAgentSkill(root, 'fixture-agent');
    writeSessionKindsYaml(root, [baseDescriptor({ stages: ['not-a-real-stage'], defaultStage: 'not-a-real-stage' })]);

    // The loader must not throw or drop the descriptor — semantic validation
    // is validateSessionKinds's job, not the loader's.
    let descs: SessionKindDescriptor[] = [];
    assert.doesNotThrow(() => { descs = loadSessionKinds(root); });
    assert.equal(descs.length, 1);
    assert.deepEqual(descs[0].stages, ['not-a-real-stage'], 'the loader must carry the same offending value through, unmodified');

    const findings = validateSessionKinds(root);
    const f = findings.find((x) => x.check === 'session-kinds/unknown-stage');
    assert.ok(f, 'validateSessionKinds must flag the exact value the loader accepted — the same evidence, not a different, more permissive parse');
    assert.ok(f!.message.includes('not-a-real-stage'));
  });
});

