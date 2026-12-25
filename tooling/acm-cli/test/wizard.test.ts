import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { describe, it } from 'node:test';
import { parseAndValidateACM } from '../src/parser.js';
import {
  buildManifestMarkdown,
  collectAnswers,
  computeRiskFloor,
  validateContractAnswer,
  validateGenerated,
  WizardAnswers
} from '../src/wizard.js';

const na = { status: 'not_applicable' };

function baseAnswers(overrides: Partial<WizardAnswers> = {}): WizardAnswers {
  return {
    version: '1.2',
    changeType: 'feature',
    tags: ['cli'],
    contracts: {
      idempotency: { status: 'guaranteed', evidence: 'src/a.ts:1-5 — dedupe key' },
      concurrency_safety: { status: 'conditional', conditions: 'single writer' },
      horizontal_scalability: na,
      strict_ordering: na,
      data_loss_safety: { status: 'unsupported', failure_mode: 'dual write can drop' }
    },
    primitives: {
      consistency_model: 'not_applicable',
      delivery_semantics: 'not_applicable',
      degradation_mode: 'fail_closed',
      backpressure_strategy: 'not_applicable'
    },
    riskLevel: 'critical',
    sections: ['a', 'b', 'c', 'd'],
    ...overrides
  };
}

function scripted(inputs: string[]) {
  const prompts: string[] = [];
  const logs: string[] = [];
  const queue = [...inputs];
  return {
    prompts,
    logs,
    ask: async (q: string) => {
      prompts.push(q);
      assert.ok(queue.length > 0, `script exhausted at prompt: ${q}`);
      return queue.shift()!;
    },
    log: (m: string) => logs.push(m)
  };
}

describe('buildManifestMarkdown', () => {
  it('produces a block that validates with no errors', () => {
    const md = buildManifestMarkdown(baseAnswers());
    assert.match(md, /^<!-- ACM-START -->/);
    assert.match(md, /<!-- ACM-END -->\n$/);
    const result = validateGenerated(md);
    assert.deepEqual(result.validation.errors, []);
    assert.equal(parseAndValidateACM(md.replace(/<!--.*?-->/g, '').trim()).isValid, true);
  });
});

describe('computeRiskFloor', () => {
  it('maps contract states to floors', () => {
    const a = baseAnswers().contracts;
    assert.equal(computeRiskFloor(a, 'not_applicable').level, 'critical');
    assert.equal(computeRiskFloor({ ...a, data_loss_safety: { status: 'unknown' } }, 'x').level, 'high');
    assert.equal(
      computeRiskFloor({ ...a, data_loss_safety: na, concurrency_safety: { status: 'unsupported' } }, 'x').level,
      'medium'
    );
    assert.equal(computeRiskFloor({ ...a, data_loss_safety: na }, 'unbounded_buffer_risk').level, 'medium');
    assert.equal(computeRiskFloor({ ...a, data_loss_safety: na, concurrency_safety: na }, 'fail_fast').level, 'low');
  });
});

describe('proof obligations', () => {
  it('rejects guaranteed without evidence and conditional without conditions', () => {
    assert.ok(validateContractAnswer('idempotency', { status: 'guaranteed' }));
    assert.ok(validateContractAnswer('idempotency', { status: 'conditional', conditions: ' ' }));
    assert.equal(validateContractAnswer('idempotency', { status: 'guaranteed', evidence: 'a.ts:1' }), null);
  });

  it('re-prompts in the wizard until evidence/conditions are supplied', async () => {
    const s = scripted([
      '', '', // change type, tags
      '1', '', 'ab', 'src/x.ts:1 — lock', // idempotency guaranteed: blank, short, ok
      '2', '', 'one writer', // concurrency conditional
      '', '', '', // remaining contracts default
      '', // distributed gate: N
      '', // risk default (low)
      '1', '2', '3', '4'
    ]);
    const answers = await collectAnswers(s.ask, s.log);
    assert.equal(answers.contracts.idempotency.evidence, 'src/x.ts:1 — lock');
    assert.equal(answers.contracts.concurrency_safety.conditions, 'one writer');
    assert.equal(s.logs.filter((l) => /required/.test(l)).length, 3);
    assert.equal(validateGenerated(buildManifestMarkdown(answers)).validation.isValid, true);
  });
});

describe('wizard defaults and risk floor', () => {
  it('skipping distributed primitives yields not_applicable / fail_closed', async () => {
    const s = scripted(['', '', '', '', '', '', '', '', '', '1', '2', '3', '4']);
    const a = await collectAnswers(s.ask, s.log);
    assert.deepEqual(a.primitives, {
      consistency_model: 'not_applicable',
      delivery_semantics: 'not_applicable',
      degradation_mode: 'fail_closed',
      backpressure_strategy: 'not_applicable'
    });
    assert.equal(a.riskLevel, 'low');
    assert.equal(validateGenerated(buildManifestMarkdown(a)).validation.isValid, true);
  });

  it('rejects a risk level below the floor and accepts N/A sections', async () => {
    const s = scripted([
      '', '',
      '', '', '', '', '3', '', // data_loss_safety unsupported, no failure mode
      '', // gate N
      '1', '3', // risk: low rejected, then high? (3 = high) still below critical
      '4', // critical
      '-', '-', '-', '-'
    ]);
    const a = await collectAnswers(s.ask, s.log);
    assert.equal(a.riskLevel, 'critical');
    assert.equal(s.logs.filter((l) => /Rejected/.test(l)).length, 2);
    assert.equal(a.sections[0], 'N/A — no boundary impact in this section.');
    assert.equal(validateGenerated(buildManifestMarkdown(a)).validation.isValid, true);
  });
});

describe('acm-cli init process', () => {
  it('exits 1 without hanging when stdin is not a TTY', () => {
    const result = spawnSync(process.execPath, [path.resolve('dist/cli.js'), 'init'], {
      encoding: 'utf8',
      input: '',
      timeout: 10000
    });
    assert.equal(result.status, 1);
    assert.match(result.stderr, /npx @roblarsen\/acm-cli init/);
  });
});
