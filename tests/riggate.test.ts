import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { generateEngineerBrief } from '../server/geminiExplainer';
import { getBlindSpotNote, runDeterministicAudit as runCoreAudit } from '../src/core/index';
import { runDeterministicAudit } from '../src/shared/auditor';
import { evaluateStaleness, type AuditSnapshot } from '../src/shared/auditState';
import { computeFindingCounts, isCrossCheckFinding } from '../src/shared/counts';
import {
  buildAuditArtifactJson,
  formatCiGateSnippet,
  formatGitHubPrMarkdown,
  formatReportMarkdown,
} from '../src/shared/export';
import { computeAuditDigests, sha256Hex } from '../src/shared/integrity';
import { computeLineDiff, getSuggestedFix } from '../src/shared/patcher';
import { PRESET_FIXTURES } from '../src/shared/presets';
import { redactSensitiveText, scanSensitiveContent } from '../src/shared/redaction';

describe('Fixture Runner (deterministic)', () => {
  const expectedVerdicts: Record<string, string> = {
    'arm-inverted-elbow': 'BLOCK',
    'mobile-base-tf': 'BLOCK',
    'gripper-payload-mismatch': 'WARN',
    'rover-clean-baseline': 'PASS',
  };

  for (const preset of PRESET_FIXTURES) {
    it(`audits preset "${preset.id}" as ${expectedVerdicts[preset.id]} with unified counts`, () => {
      const report = runDeterministicAudit({
        configText: preset.configText,
        format: preset.format,
        controllerText: preset.controllerText,
        controllerFormat: preset.controllerFormat,
        taskPrompt: preset.taskPrompt,
      });

      assert.equal(report.status, expectedVerdicts[preset.id]);
      assert.equal(Boolean(report.parseBlocked), false);

      const derived = computeFindingCounts(report.findings);
      assert.equal(report.counts.block, derived.block);
      assert.equal(report.counts.warn, derived.warn);
      assert.equal(report.counts.pass, derived.pass);
      assert.equal(report.counts.total, derived.total);

      const momentArm = report.findings.find((f) => f.ruleId === 'TASK-MOMENT-ARM');
      if (preset.id === 'arm-inverted-elbow') {
        assert.ok(momentArm, 'Expected TASK-MOMENT-ARM heuristic warning on 6-DOF arm preset');
        assert.match(momentArm.message, /heuristic estimate/i);
        assert.equal(isCrossCheckFinding(momentArm), true);
      } else {
        assert.equal(momentArm, undefined, `Did not expect TASK-MOMENT-ARM on ${preset.id}`);
      }
    });
  }
});

describe('URDF/XML parser & structural recovery (deterministic)', () => {
  it('attributes unclosed <joint> opening tag spanning newline to the opening line while keeping native token line', () => {
    const urdf = [
      '<robot name="arm">',
      '  <link name="base"/>',
      '  <link name="wrist"/>',
      '  <joint name="wrist_pitch" type="revolute"',
      '    <parent link="base"/>',
      '    <child link="wrist"/>',
      '    <limit lower="-1.0" upper="1.0" effort="10" velocity="2"/>',
      '  </joint>',
      '</robot>',
    ].join('\n');

    const report = runDeterministicAudit({
      configText: urdf,
      format: 'urdf',
      controllerText: '',
      controllerFormat: 'auto',
      taskPrompt: '',
    });

    assert.equal(report.status, 'BLOCK');
    assert.equal(report.parseBlocked, true);
    assert.equal(report.counts.pass, 0, 'Must suppress fake pass findings during parse failure');
    assert.ok(report.counts.block >= 1, 'Must emit at least one blocking parse finding');

    const syntaxFinding = report.findings.find((f) => f.ruleId === 'URDF-SYNTAX');
    assert.ok(syntaxFinding, 'Expected URDF-SYNTAX finding');
    assert.equal(syntaxFinding.line, 4, 'Primary line must stay on opening <joint> tag line 4');
    assert.match(syntaxFinding.detail ?? '', /xml:line:5/, 'Must preserve native parser token line');
  });

  it('handles blank line between unclosed opening tag and nested child tag', () => {
    const urdf = [
      '<robot name="arm">',
      '  <link name="base"/>',
      '  <link name="wrist"/>',
      '  <joint name="wrist_pitch" type="revolute"',
      '',
      '    <parent link="base"/>',
      '    <child link="wrist"/>',
      '  </joint>',
      '</robot>',
    ].join('\n');

    const report = runDeterministicAudit({
      configText: urdf,
      format: 'urdf',
      controllerText: '',
      controllerFormat: 'auto',
      taskPrompt: '',
    });

    assert.equal(report.parseBlocked, true);
    assert.equal(report.counts.pass, 0);
    assert.equal(report.findings[0].line, 4);
    assert.match(report.findings[0].detail ?? '', /xml:line:6/);
  });

  it('accepts valid multi-line opening tags without false syntax errors', () => {
    const urdf = [
      '<robot name="arm">',
      '  <link name="base"/>',
      '  <link name="wrist"/>',
      '  <joint',
      '    name="wrist_pitch"',
      '    type="revolute">',
      '    <parent link="base"/>',
      '    <child link="wrist"/>',
      '    <limit lower="-1.0" upper="1.0" effort="10" velocity="2"/>',
      '  </joint>',
      '</robot>',
    ].join('\n');

    const report = runDeterministicAudit({
      configText: urdf,
      format: 'urdf',
      controllerText: '',
      controllerFormat: 'auto',
      taskPrompt: '',
    });

    assert.equal(Boolean(report.parseBlocked), false);
    assert.equal(report.linkCount, 2);
    assert.equal(report.jointCount, 1);
  });

  it('detects duplicate links/joints, broken parent/child refs, self-loops, and inverted/equal bounds', () => {
    const urdf = [
      '<robot name="bad_arm">',
      '  <link name="base"/>',
      '  <link name="base"/>',
      '  <link name="elbow"/>',
      '  <joint name="j1" type="revolute">',
      '    <parent link="missing_parent"/>',
      '    <child link="missing_child"/>',
      '    <limit lower="2.0" upper="-1.0" effort="10" velocity="2"/>',
      '  </joint>',
      '  <joint name="j1" type="revolute">',
      '    <parent link="elbow"/>',
      '    <child link="elbow"/>',
      '    <limit lower="1.0" upper="1.0" effort="10" velocity="2"/>',
      '  </joint>',
      '</robot>',
    ].join('\n');

    const report = runDeterministicAudit({
      configText: urdf,
      format: 'urdf',
      controllerText: '',
      controllerFormat: 'auto',
      taskPrompt: '',
    });

    const rules = new Set(report.findings.map((f) => f.ruleId));
    assert.equal(report.status, 'BLOCK');
    assert.ok(rules.has('LINK-DUPLICATE'), 'Expected LINK-DUPLICATE');
    assert.ok(rules.has('JOINT-DUPLICATE'), 'Expected JOINT-DUPLICATE');
    assert.ok(rules.has('JOINT-PARENT-REF'), 'Expected JOINT-PARENT-REF');
    assert.ok(rules.has('JOINT-CHILD-REF'), 'Expected JOINT-CHILD-REF');
    assert.ok(rules.has('JOINT-SELF-LOOP'), 'Expected JOINT-SELF-LOOP');
    assert.equal(
      report.findings.filter((f) => f.ruleId === 'JOINT-BOUND-INVERTED').length,
      2,
      'Expected inverted (2.0 > -1.0) and equal (1.0 === 1.0) bounds findings'
    );
  });
});

describe('YAML & JSON parser recovery (deterministic)', () => {
  it('blocks malformed YAML tab indentation with exact line and zero pass findings', () => {
    const yaml = 'robot: arm\njoints:\n\t- name: j1\n';
    const report = runDeterministicAudit({
      configText: yaml,
      format: 'yaml',
      controllerText: '',
      controllerFormat: 'auto',
      taskPrompt: '',
    });

    assert.equal(report.status, 'BLOCK');
    assert.equal(report.parseBlocked, true);
    assert.equal(report.counts.pass, 0);
    assert.ok(report.counts.block >= 1);
    assert.equal(report.findings[0].ruleId, 'YAML-SYNTAX');
    assert.equal(report.findings[0].line, 3);
    assert.match(report.findings[0].detail ?? '', /yaml:line:3/);
  });

  it('blocks JSON unclosed brace, unclosed quote, and bare NaN with honest attribution', () => {
    const unclosedBrace = '{\n  "robot": "test",\n  "joints": [\n    { "name": "j1", "lower": -1, "upper": 1 }\n';
    const rBrace = runDeterministicAudit({
      configText: unclosedBrace,
      format: 'json',
      controllerText: '',
      controllerFormat: 'auto',
      taskPrompt: '',
    });
    assert.equal(rBrace.parseBlocked, true);
    assert.equal(rBrace.counts.pass, 0);
    assert.equal(rBrace.findings[0].ruleId, 'JSON-SYNTAX');
    assert.equal(rBrace.findings[0].line, 3);
    assert.match(rBrace.findings[0].detail ?? '', /json:line:/);

    const unclosedQuote = '{\n  "robot": "unclosed\n}';
    const rQuote = runDeterministicAudit({
      configText: unclosedQuote,
      format: 'json',
      controllerText: '',
      controllerFormat: 'auto',
      taskPrompt: '',
    });
    assert.equal(rQuote.parseBlocked, true);
    assert.equal(rQuote.counts.pass, 0);
    assert.equal(rQuote.findings[0].line, 2);

    const bareNaN = '{\n  "robot": "test",\n  "effort": NaN\n}';
    const rNaN = runDeterministicAudit({
      configText: bareNaN,
      format: 'json',
      controllerText: '',
      controllerFormat: 'auto',
      taskPrompt: '',
    });
    assert.equal(rNaN.parseBlocked, true);
    assert.equal(rNaN.counts.pass, 0);
    assert.equal(rNaN.findings[0].line, 3);
  });

  it('never emits misleading PASS rules when primary parse is blocked', () => {
    const broken = '<robot><link name="base"';
    const report = runDeterministicAudit({
      configText: broken,
      format: 'urdf',
      controllerText: '',
      controllerFormat: 'auto',
      taskPrompt: '',
    });

    const passRules = report.findings.filter((f) => f.severity === 'PASS').map((f) => f.ruleId);
    assert.equal(report.parseBlocked, true);
    assert.deepEqual(passRules, []);
  });
});

describe('Cross-file drift & staleness state machine (deterministic)', () => {
  it('marks prior verdict stale independently for Robot Spec, Controller-Set, and Task Note', () => {
    const baseline: AuditSnapshot = {
      primary: '<robot name="rover"/>',
      controller: 'joints:\n  fl_drive:\n    velocity: 2.0\n',
      task: 'Roll 0.5 kg sensor at 0.3 m/s.',
    };

    assert.equal(evaluateStaleness(baseline, baseline).isStale, false);
    assert.deepEqual(evaluateStaleness(baseline, baseline).staleSources, []);

    const primaryEdited = evaluateStaleness({ ...baseline, primary: '<robot name="rover_v2"/>' }, baseline);
    assert.equal(primaryEdited.isStale, true);
    assert.equal(primaryEdited.primaryDirty, true);
    assert.equal(primaryEdited.controllerDirty, false);
    assert.equal(primaryEdited.taskDirty, false);
    assert.deepEqual(primaryEdited.staleSources, ['Robot Spec']);

    const controllerEdited = evaluateStaleness(
      { ...baseline, controller: 'joints:\n  fl_drive:\n    velocity: 9.0\n' },
      baseline
    );
    assert.deepEqual(controllerEdited.staleSources, ['Controller']);

    const taskEdited = evaluateStaleness(
      { ...baseline, task: 'Carry 4.0 kg payload at 1.2 m/s.' },
      baseline
    );
    assert.deepEqual(taskEdited.staleSources, ['Task Note']);

    const allEdited = evaluateStaleness(
      { primary: 'a', controller: 'b', task: 'c' },
      baseline
    );
    assert.deepEqual(allEdited.staleSources, ['Robot Spec', 'Controller', 'Task Note']);

    // Re-audit resets staleness
    const reAudited = { primary: 'a', controller: 'b', task: 'c' };
    assert.equal(evaluateStaleness(reAudited, reAudited).isStale, false);
  });

  it('detects controller override drift and counts it as Cross-Check', () => {
    const arm = PRESET_FIXTURES.find((p) => p.id === 'arm-inverted-elbow')!;
    const report = runDeterministicAudit({
      configText: arm.configText,
      format: arm.format,
      controllerText: arm.controllerText,
      controllerFormat: arm.controllerFormat,
      taskPrompt: arm.taskPrompt,
    });

    const driftFindings = report.findings.filter((f) => f.ruleId.startsWith('DRIFT-'));
    assert.ok(driftFindings.length > 0, 'Expected cross-file drift findings on arm preset');
    for (const f of driftFindings) {
      assert.equal(isCrossCheckFinding(f), true);
    }
    const derived = computeFindingCounts(report.findings);
    assert.ok(derived.cross >= driftFindings.length);
  });
});

describe('Draft fixes & diff scoping (deterministic)', () => {
  it('inserts missing > on unclosed URDF joint line preserving indentation and recovering parse counts', () => {
    const urdf = [
      '<robot name="arm">',
      '  <link name="base"/>',
      '  <link name="wrist"/>',
      '    <joint name="wrist_pitch" type="revolute"',
      '      <parent link="base"/>',
      '      <child link="wrist"/>',
      '      <limit lower="-1.0" upper="1.0" effort="10" velocity="2"/>',
      '    </joint>',
      '</robot>',
    ].join('\n');

    const before = runDeterministicAudit({
      configText: urdf,
      format: 'urdf',
      controllerText: '',
      controllerFormat: 'auto',
      taskPrompt: '',
    });
    const fix = getSuggestedFix(before.findings[0], urdf, '', before.joints);
    assert.ok(fix, 'Expected syntax fix for unclosed joint tag');
    assert.equal(fix.fixKind, 'syntax');
    assert.match(fix.disclaimer, /Draft Syntax Edit/i);

    const beforeLines = urdf.split('\n');
    const afterLines = fix.nextText.split('\n');
    assert.equal(afterLines.length, beforeLines.length, 'Must not add/drop lines');
    assert.equal(
      afterLines[3],
      '    <joint name="wrist_pitch" type="revolute">',
      'Must preserve exact leading indentation and close tag with >'
    );
    for (let i = 0; i < beforeLines.length; i++) {
      if (i !== 3) assert.equal(afterLines[i], beforeLines[i], `Unexpected edit on line ${i + 1}`);
    }

    const diff = computeLineDiff(urdf, fix.nextText);
    assert.equal(diff.filter((d) => d.type === 'del').length, 1);
    assert.equal(diff.filter((d) => d.type === 'add').length, 1);

    const after = runDeterministicAudit({
      configText: fix.nextText,
      format: 'urdf',
      controllerText: '',
      controllerFormat: 'auto',
      taskPrompt: '',
    });
    assert.equal(Boolean(after.parseBlocked), false);
    assert.equal(after.linkCount, 2);
    assert.equal(after.jointCount, 1);
  });

  it('produces non-no-op, line-scoped fixes for arm-inverted-elbow without corrupting indentation', () => {
    const arm = PRESET_FIXTURES.find((p) => p.id === 'arm-inverted-elbow')!;
    const report = runDeterministicAudit({
      configText: arm.configText,
      format: arm.format,
      controllerText: arm.controllerText,
      controllerFormat: arm.controllerFormat,
      taskPrompt: arm.taskPrompt,
    });

    const fixes = report.findings
      .map((f) => getSuggestedFix(f, arm.configText, arm.controllerText, report.joints))
      .filter((f): f is NonNullable<typeof f> => Boolean(f));

    assert.ok(fixes.length > 0, 'Expected draft fixes for arm-inverted-elbow');

    for (const fix of fixes) {
      const sourceText = fix.source === 'controller' ? arm.controllerText : arm.configText;
      assert.notEqual(fix.nextText, sourceText, `Fix ${fix.label} must not be a no-op`);

      const diff = computeLineDiff(sourceText, fix.nextText);
      const changed = diff.filter((d) => d.type !== 'same');
      assert.ok(changed.length > 0, `Fix ${fix.label} must produce diff lines`);

      const origIndent = sourceText.split('\n')[fix.line - 1]?.match(/^\s*/)?.[0] ?? '';
      const nextIndent = fix.nextText.split('\n')[fix.line - 1]?.match(/^\s*/)?.[0] ?? '';
      assert.equal(nextIndent, origIndent, `Fix ${fix.label} must preserve indentation on L${fix.line}`);
    }

    const invertedFinding = report.findings.find((f) => f.ruleId === 'JOINT-BOUND-INVERTED')!;
    const swapFix = getSuggestedFix(invertedFinding, arm.configText, arm.controllerText, report.joints)!;
    assert.equal(swapFix.fixKind, 'bounds');
    const afterSwap = runDeterministicAudit({
      configText: swapFix.nextText,
      format: arm.format,
      controllerText: arm.controllerText,
      controllerFormat: arm.controllerFormat,
      taskPrompt: arm.taskPrompt,
    });
    assert.equal(
      afterSwap.findings.some((f) => f.ruleId === 'JOINT-BOUND-INVERTED'),
      false,
      'Swapping bounds must clear JOINT-BOUND-INVERTED'
    );
  });
});

describe('Fallback Engineer Brief & export integrity (offline / mocked fallback)', () => {
  it('returns grounded fallback brief schema in grounded-only mode (no live Gemini call)', async () => {
    const arm = PRESET_FIXTURES[0];
    const report = runDeterministicAudit({
      configText: arm.configText,
      format: arm.format,
      controllerText: arm.controllerText,
      controllerFormat: arm.controllerFormat,
      taskPrompt: arm.taskPrompt,
    });

    const brief = await generateEngineerBrief(report, true);
    assert.equal(brief.mode, 'fallback');
    assert.equal(brief.fallbackCode, 'GROUNDED_ONLY');
    assert.ok(brief.plain_english_summary.length > 0);
    assert.ok(brief.dry_run_checklist.length >= 3);
    assert.ok(brief.human_verification_required.length > 0);
  });

  it('gracefully falls back with MISSING_KEY when no Gemini API key is configured', async () => {
    const prevKey = process.env.GEMINI_API_KEY;
    delete process.env.GEMINI_API_KEY;
    try {
      const rover = PRESET_FIXTURES.find((p) => p.id === 'rover-clean-baseline')!;
      const report = runDeterministicAudit({
        configText: rover.configText,
        format: rover.format,
        controllerText: rover.controllerText,
        controllerFormat: rover.controllerFormat,
        taskPrompt: rover.taskPrompt,
      });

      const brief = await generateEngineerBrief(report, false);
      assert.equal(brief.mode, 'fallback');
      assert.equal(brief.fallbackCode, 'MISSING_KEY');
    } finally {
      if (prevKey !== undefined) process.env.GEMINI_API_KEY = prevKey;
    }
  });

  it('exports consistent JSON artifact, PR Markdown, and starter CI gate snippet', () => {
    const arm = PRESET_FIXTURES[0];
    const report = runDeterministicAudit({
      configText: arm.configText,
      format: arm.format,
      controllerText: arm.controllerText,
      controllerFormat: arm.controllerFormat,
      taskPrompt: arm.taskPrompt,
    });

    const artifact = JSON.parse(buildAuditArtifactJson(report));
    assert.equal(artifact.verdict, report.status);
    assert.equal(artifact.counts.block, report.counts.block);
    assert.equal(artifact.counts.warn, report.counts.warn);
    assert.equal(artifact.counts.pass, report.counts.pass);
    assert.equal(artifact.provenance.engine_mode, 'Engine: Hybrid + Fallback');
    assert.equal(artifact.provenance.brief_mode, 'Grounded Fallback');
    assert.equal(artifact.digests.algorithm, 'sha256');
    assert.equal(artifact.digests.composite_sha256, report.digests?.compositeSha256);
    assert.ok(Array.isArray(artifact.skipped_coverage) && artifact.skipped_coverage.length > 0);

    const fullMd = formatReportMarkdown(report);
    assert.match(fullMd, /Engine: Hybrid \+ Fallback/);
    assert.match(fullMd, /Grounded Fallback/);
    assert.match(fullMd, /Composite SHA-256/);
    assert.match(fullMd, /Skipped \/ Unchecked Coverage/);

    const md = formatGitHubPrMarkdown(report);
    assert.match(md, /RigGate Pre-Flight Gate/);
    assert.match(md, /Human Sign-Off Required/);
    assert.match(md, /Skipped \/ Unchecked Coverage/);
    assert.match(md, /Provenance &amp; SHA-256 Digests/);

    const ci = formatCiGateSnippet(report);
    assert.match(ci, /GITHUB_STEP_SUMMARY/);
    assert.match(ci, /audit\.json/);
    assert.match(ci, /pr-checklist\.md/);
  });
});

describe('SHA-256 digests, redaction safeguards, and skipped coverage (deterministic)', () => {
  it('matches Node crypto SHA-256 across empty, ASCII, and UTF-8 inputs', () => {
    for (const sample of ['', 'riggate', 'robot: arm\nlimit: -1.57\n', 'torque: 12.5 N·m ✓']) {
      const expected = createHash('sha256').update(sample, 'utf8').digest('hex');
      assert.equal(sha256Hex(sample), expected);
    }
  });

  it('produces reproducible composite digests that change when any input changes', () => {
    const base = computeAuditDigests({
      configText: '<robot name="a"/>',
      controllerText: 'limits: {}',
      taskPrompt: 'Move 1 kg',
    });
    const sameNormalized = computeAuditDigests({
      configText: '<robot name="a"/>',
      controllerText: 'limits: {}',
      taskPrompt: 'Move 1 kg',
    });
    assert.equal(base.compositeSha256, sameNormalized.compositeSha256);

    const changedSpec = computeAuditDigests({
      configText: '<robot name="b"/>',
      controllerText: 'limits: {}',
      taskPrompt: 'Move 1 kg',
    });
    assert.notEqual(base.inputSpecSha256, changedSpec.inputSpecSha256);
    assert.equal(base.controllerSetSha256, changedSpec.controllerSetSha256);
    assert.notEqual(base.compositeSha256, changedSpec.compositeSha256);

    const changedCtrl = computeAuditDigests({
      configText: '<robot name="a"/>',
      controllerText: 'limits: { v: 2 }',
      taskPrompt: 'Move 1 kg',
    });
    assert.notEqual(base.controllerSetSha256, changedCtrl.controllerSetSha256);
    assert.notEqual(base.compositeSha256, changedCtrl.compositeSha256);

    const changedTask = computeAuditDigests({
      configText: '<robot name="a"/>',
      controllerText: 'limits: {}',
      taskPrompt: 'Move 2 kg',
    });
    assert.notEqual(base.taskNoteSha256, changedTask.taskNoteSha256);
    assert.notEqual(base.compositeSha256, changedTask.compositeSha256);
  });

  it('detects and redacts sensitive tokens, credential assignments, local paths, and internal identifiers without echoing secrets', () => {
    const syntheticToken = 'sk' + '-' + 'AbCdEfGhIjKlMnOpQrStUvWx1234';
    const syntheticText = [
      `token: ${syntheticToken}`,
      'mesh_path: /Users/engineer/private_bot/arm.stl',
      'endpoint: https://robot:secretpass@internal.lab/api',
      'customer_id: acme-robotics-9042',
    ].join('\n');

    const scan = scanSensitiveContent([{ text: syntheticText }]);
    assert.equal(scan.hasSensitiveContent, true);
    const ids = new Set(scan.categories.map((c) => c.id));
    assert.ok(ids.has('api_key'));
    assert.ok(ids.has('local_path'));
    assert.ok(ids.has('url_credentials'));
    assert.ok(ids.has('internal_identifier'));
    assert.ok(!JSON.stringify(scan).includes(syntheticToken));
    assert.ok(!JSON.stringify(scan).includes('acme-robotics-9042'));

    const redacted = redactSensitiveText(syntheticText);
    assert.ok(!redacted.includes(syntheticToken));
    assert.ok(!redacted.includes('/Users/engineer/'));
    assert.ok(!redacted.includes('secretpass'));
    assert.ok(!redacted.includes('acme-robotics-9042'));
  });

  it('separates skipped/unchecked meshes, xacro macros, inertia, launch overrides, motor registers, dynamics/collisions, and thermal/E-stop limits from PASS counts', () => {
    const urdf = [
      '<robot name="macro_arm" xmlns:xacro="http://www.ros.org/wiki/xacro">',
      '  <xacro:property name="arm_len" value="$(arg len)" />',
      '  <link name="base">',
      '    <visual><geometry><mesh filename="package://my_bot/meshes/base.stl"/></geometry></visual>',
      '  </link>',
      '  <link name="tip"/>',
      '  <joint name="j1" type="revolute">',
      '    <parent link="base"/>',
      '    <child link="tip"/>',
      '    <limit lower="-1.0" upper="1.0" effort="10" velocity="2"/>',
      '  </joint>',
      '</robot>',
    ].join('\n');

    const report = runDeterministicAudit({
      configText: urdf,
      format: 'urdf',
      controllerText: '',
      controllerFormat: 'auto',
      taskPrompt: '',
    });

    const ids = new Set((report.skippedCoverage ?? []).map((item) => item.id));
    assert.ok(ids.has('inertia-matrices'));
    assert.ok(ids.has('external-meshes'));
    assert.ok(ids.has('xacro-macros'));
    assert.ok(ids.has('launch-overrides'));
    assert.ok(ids.has('motor-registers'));
    assert.ok(ids.has('dynamics-collision-tipover'));
    assert.ok(ids.has('thermal-estop'));
  });
});

describe('Framework-agnostic core & headless CLI parity (deterministic)', () => {
  it('tags findings with blind spots and matches web engine verdict via src/core/index', () => {
    const arm = PRESET_FIXTURES[0];
    const webReport = runDeterministicAudit({
      configText: arm.configText,
      format: arm.format,
      controllerText: arm.controllerText,
      controllerFormat: arm.controllerFormat,
      taskPrompt: arm.taskPrompt,
    });
    const coreReport = runCoreAudit({
      configText: arm.configText,
      format: arm.format,
      controllerText: arm.controllerText,
      controllerFormat: arm.controllerFormat,
      taskPrompt: arm.taskPrompt,
    });

    assert.equal(coreReport.status, webReport.status);
    assert.deepEqual(coreReport.counts, webReport.counts);
    assert.equal(coreReport.digests?.compositeSha256, webReport.digests?.compositeSha256);

    const momentArm = coreReport.findings.find((f) => f.ruleId === 'TASK-MOMENT-ARM')!;
    assert.equal(getBlindSpotNote(momentArm).tag, 'Inertia');
  });

  it('exits 0 on PASS, 1 on BLOCK, respects --fail-on-warn, and emits matching SHA-256 artifacts', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'riggate-cli-test-'));
    try {
      const jsonOut = path.join(tmpDir, 'audit.json');
      const mdOut = path.join(tmpDir, 'report.md');

      const passRun = spawnSync(
        'npx',
        ['tsx', 'cli/riggate-audit.ts', '--fixture', 'rover-clean-baseline', '--quiet'],
        { encoding: 'utf8' }
      );
      assert.equal(passRun.status, 0, passRun.stderr);
      assert.match(passRun.stdout, /RigGate Pre-Flight Audit — PASS/);

      const warnDefault = spawnSync(
        'npx',
        ['tsx', 'cli/riggate-audit.ts', '--fixture', 'gripper-payload-mismatch', '--quiet'],
        { encoding: 'utf8' }
      );
      assert.equal(warnDefault.status, 0, warnDefault.stderr);

      const warnStrict = spawnSync(
        'npx',
        [
          'tsx',
          'cli/riggate-audit.ts',
          '--fixture',
          'gripper-payload-mismatch',
          '--fail-on-warn',
          '--quiet',
        ],
        { encoding: 'utf8' }
      );
      assert.equal(warnStrict.status, 1);

      const blockRun = spawnSync(
        'npx',
        [
          'tsx',
          'cli/riggate-audit.ts',
          '--fixture',
          'arm-inverted-elbow',
          '--json-out',
          jsonOut,
          '--md-out',
          mdOut,
          '--quiet',
        ],
        { encoding: 'utf8' }
      );
      assert.equal(blockRun.status, 1);

      const arm = PRESET_FIXTURES[0];
      const expected = runCoreAudit({
        configText: arm.configText,
        format: arm.format,
        controllerText: arm.controllerText,
        controllerFormat: arm.controllerFormat,
        taskPrompt: arm.taskPrompt,
      });
      const artifact = JSON.parse(fs.readFileSync(jsonOut, 'utf8'));
      const md = fs.readFileSync(mdOut, 'utf8');

      assert.equal(artifact.verdict, expected.status);
      assert.equal(artifact.digests.composite_sha256, expected.digests?.compositeSha256);
      assert.match(md, new RegExp(expected.digests!.compositeSha256));
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
