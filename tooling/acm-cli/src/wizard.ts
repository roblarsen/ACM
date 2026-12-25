import readline from 'node:readline/promises';
import YAML from 'yaml';
import { parseAndValidateACM } from './parser.js';
import { ACMValidationResult, MANDATORY_SECTIONS } from './types.js';

export type ChangeType = 'feature' | 'refactor' | 'bugfix' | 'hotfix' | 'infra';
export type RiskLevel = 'low' | 'medium' | 'high' | 'critical';
export type ContractName =
  | 'idempotency'
  | 'concurrency_safety'
  | 'horizontal_scalability'
  | 'strict_ordering'
  | 'data_loss_safety';

export interface ContractAnswer {
  status: string;
  evidence?: string;
  conditions?: string;
  failure_mode?: string;
}

export interface WizardAnswers {
  version: string;
  changeType: ChangeType;
  tags: string[];
  contracts: Record<ContractName, ContractAnswer>;
  primitives: {
    consistency_model: string;
    delivery_semantics: string;
    degradation_mode: string;
    backpressure_strategy: string;
  };
  riskLevel: RiskLevel;
  sections: string[];
}

export const CONTRACT_NAMES: ContractName[] = [
  'idempotency',
  'concurrency_safety',
  'horizontal_scalability',
  'strict_ordering',
  'data_loss_safety'
];

const CHANGE_TYPES = ['feature', 'bugfix', 'refactor', 'hotfix', 'infra'];
const STATUSES = ['guaranteed', 'conditional', 'unsupported', 'not_applicable', 'unknown'];
const CONSISTENCY = ['eventual', 'read_your_writes', 'monotonic_reads', 'linearizable', 'not_applicable', 'unknown'];
const DELIVERY = ['at_most_once', 'at_least_once', 'exactly_once_claimed', 'not_applicable', 'unknown'];
const DEGRADATION = ['fail_closed', 'fail_open', 'stale_reads', 'partial_unavailable', 'unknown'];
const BACKPRESSURE = ['fail_fast', 'queue_bounded', 'shed_load', 'unbounded_buffer_risk', 'not_applicable'];
const RISK_ORDER: RiskLevel[] = ['low', 'medium', 'high', 'critical'];

export const NA_SECTION_TEXT = 'N/A — no boundary impact in this section.';

export interface RiskFloor {
  level: RiskLevel;
  reason: string;
}

/** Minimum risk_level allowed by the declared contracts (mirrors parser risk-floor rules). */
export function computeRiskFloor(
  contracts: Record<ContractName, ContractAnswer>,
  backpressure: string
): RiskFloor {
  if (contracts.data_loss_safety.status === 'unsupported') {
    return { level: 'critical', reason: "'data_loss_safety' is 'unsupported'" };
  }
  if (contracts.data_loss_safety.status === 'unknown') {
    return { level: 'high', reason: "'data_loss_safety' is 'unknown'" };
  }
  if (contracts.concurrency_safety.status === 'unsupported') {
    return { level: 'medium', reason: "'concurrency_safety' is 'unsupported'" };
  }
  if (contracts.concurrency_safety.status === 'unknown') {
    return { level: 'medium', reason: "'concurrency_safety' is 'unknown'" };
  }
  if (backpressure === 'unbounded_buffer_risk') {
    return { level: 'medium', reason: "'backpressure_strategy' is 'unbounded_buffer_risk'" };
  }
  return { level: 'low', reason: 'no contract raises the floor' };
}

/** Returns an error message if a contract answer violates its proof obligation. */
export function validateContractAnswer(name: string, answer: ContractAnswer): string | null {
  if (answer.status === 'guaranteed' && (answer.evidence ?? '').trim().length < 3) {
    return `'${name}' is guaranteed: evidence (>= 3 chars) is required, e.g. src/file.ts:10-25 — reason.`;
  }
  if (answer.status === 'conditional' && (answer.conditions ?? '').trim().length < 3) {
    return `'${name}' is conditional: conditions (>= 3 chars) are required.`;
  }
  return null;
}

export function buildManifestMarkdown(answers: WizardAnswers): string {
  const contracts: Record<string, Record<string, string>> = {};
  for (const name of CONTRACT_NAMES) {
    const c = answers.contracts[name];
    const entry: Record<string, string> = { status: c.status };
    if (c.evidence?.trim()) entry.evidence = c.evidence.trim();
    if (c.conditions?.trim()) entry.conditions = c.conditions.trim();
    if (c.failure_mode?.trim()) entry.failure_mode = c.failure_mode.trim();
    contracts[name] = entry;
  }

  const frontmatter: Record<string, unknown> = {
    acm_version: answers.version,
    change_type: answers.changeType,
    risk_level: answers.riskLevel,
    contracts,
    distributed_primitives: answers.primitives
  };
  if (answers.tags.length > 0) frontmatter.tags = answers.tags;

  const body = MANDATORY_SECTIONS.map((title, i) => `### ${title}\n${answers.sections[i].trim()}\n`).join('\n');

  return `<!-- ACM-START -->\n---\n${YAML.stringify(frontmatter)}---\n\n${body}<!-- ACM-END -->\n`;
}

export type Ask = (question: string) => Promise<string>;
export type Log = (message: string) => void;

async function askMenu(ask: Ask, log: Log, label: string, options: string[], defaultValue: string): Promise<string> {
  const defaultIndex = options.indexOf(defaultValue) + 1;
  log(`\n${label}`);
  options.forEach((o, i) => log(`  ${i + 1}: ${o}`));
  for (;;) {
    const raw = (await ask(`Choose 1-${options.length} [${defaultIndex}: ${defaultValue}]: `)).trim();
    if (raw === '') return defaultValue;
    const n = Number(raw);
    if (Number.isInteger(n) && n >= 1 && n <= options.length) return options[n - 1];
    if (options.includes(raw)) return raw;
    log(`  Invalid choice "${raw}".`);
  }
}

async function askRequired(ask: Ask, log: Log, question: string, min: number): Promise<string> {
  for (;;) {
    const raw = (await ask(question)).trim();
    if (raw.length >= min) return raw;
    log(`  A value of at least ${min} characters is required.`);
  }
}

async function askYesNo(ask: Ask, question: string, defaultYes: boolean): Promise<boolean> {
  const raw = (await ask(`${question} ${defaultYes ? '(Y/n)' : '(y/N)'} `)).trim().toLowerCase();
  if (raw === '') return defaultYes;
  return raw === 'y' || raw === 'yes';
}

/** Drives the Q&A flow through injected `ask`/`log` functions so it can be tested without a TTY. */
export async function collectAnswers(ask: Ask, log: Log, version = '1.2'): Promise<WizardAnswers> {
  const changeType = (await askMenu(ask, log, 'Change type:', CHANGE_TYPES, 'feature')) as ChangeType;
  const tags = (await ask('Tags (comma-separated, optional): '))
    .split(',')
    .map((t) => t.trim())
    .filter(Boolean);

  const contracts = {} as Record<ContractName, ContractAnswer>;
  for (const name of CONTRACT_NAMES) {
    const status = await askMenu(ask, log, `Contract "${name}":`, STATUSES, 'not_applicable');
    const answer: ContractAnswer = { status };
    if (status === 'guaranteed') {
      answer.evidence = await askRequired(ask, log, '  Evidence (e.g. src/file.ts:10-25 — reason): ', 3);
    } else if (status === 'conditional') {
      answer.conditions = await askRequired(ask, log, '  Conditions: ', 3);
    } else if (status === 'unsupported') {
      const fm = (await ask('  Failure mode (recommended): ')).trim();
      if (fm.length >= 3) {
        answer.failure_mode = fm;
      } else {
        log('  ⚠ No failure_mode recorded; the validator will warn about this.');
      }
    }
    contracts[name] = answer;
  }

  let primitives = {
    consistency_model: 'not_applicable',
    delivery_semantics: 'not_applicable',
    degradation_mode: 'fail_closed',
    backpressure_strategy: 'not_applicable'
  };
  if (await askYesNo(ask, '\nDoes this change touch distributed state, queues, or network I/O?', false)) {
    primitives = {
      consistency_model: await askMenu(ask, log, 'Consistency model:', CONSISTENCY, 'not_applicable'),
      delivery_semantics: await askMenu(ask, log, 'Delivery semantics:', DELIVERY, 'not_applicable'),
      degradation_mode: await askMenu(ask, log, 'Degradation mode:', DEGRADATION, 'fail_closed'),
      backpressure_strategy: await askMenu(ask, log, 'Backpressure strategy:', BACKPRESSURE, 'not_applicable')
    };
  }

  const floor = computeRiskFloor(contracts, primitives.backpressure_strategy);
  log(`\nRisk floor: ${floor.level} (${floor.reason}).`);
  let riskLevel: RiskLevel;
  for (;;) {
    riskLevel = (await askMenu(ask, log, 'Risk level:', RISK_ORDER, floor.level)) as RiskLevel;
    if (RISK_ORDER.indexOf(riskLevel) >= RISK_ORDER.indexOf(floor.level)) break;
    log(`  Rejected: risk_level cannot be '${riskLevel}' because ${floor.reason}; minimum is '${floor.level}'.`);
  }

  const sections: string[] = [];
  log('\nNarrative sections (one line each; type "-" for "N/A").');
  for (const title of MANDATORY_SECTIONS) {
    for (;;) {
      const raw = (await ask(`${title}: `)).trim();
      if (raw === '-') {
        sections.push(NA_SECTION_TEXT);
        break;
      }
      if (raw) {
        sections.push(raw);
        break;
      }
      log('  Cannot be empty (enter "-" for N/A).');
    }
  }

  return { version, changeType, tags, contracts, primitives, riskLevel, sections };
}

export interface WizardResult {
  markdown: string;
  validation: ACMValidationResult;
}

/** Runs the wizard on real stdin/stdout, self-validating the output before returning. */
export async function runWizard(options: { version?: string } = {}): Promise<WizardResult> {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  try {
    const answers = await collectAnswers((q) => rl.question(q), (m) => console.log(m), options.version);
    return validateGenerated(buildManifestMarkdown(answers));
  } finally {
    rl.close();
  }
}

export function validateGenerated(markdown: string): WizardResult {
  const inner = markdown.replace(/<!--\s*ACM-(?:START|END)\s*-->/g, '').trim();
  return { markdown, validation: parseAndValidateACM(inner) };
}

/** Single-prompt confirmation using readline; used by CLI for overwrite and wizard launch prompts. */
export async function confirm(question: string, defaultYes = true): Promise<boolean> {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  try {
    return await askYesNo((q) => rl.question(q), question, defaultYes);
  } finally {
    rl.close();
  }
}
