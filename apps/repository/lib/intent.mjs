import { createHash } from 'node:crypto';

export const initial = Object.freeze({ threshold: 0.70, missingIsfRule: true, outreachLimit: 3 });
export const fixtures = Object.freeze([
  { id: 'borderline', label: 'Late documents · borderline score', score: 0.65, missingIsf: false, outreachCount: 1 },
  { id: 'missing-isf', label: 'Missing Importer Security Filing', score: 0.42, missingIsf: true, outreachCount: 1 },
  { id: 'routine', label: 'Ordinary case · low score', score: 0.45, missingIsf: false, outreachCount: 1 },
  { id: 'outreach-cap', label: 'Outreach allowance exhausted', score: 0.84, missingIsf: true, outreachCount: 3 },
]);

export const blocks = Object.freeze([
  { id: 'shipment', label: 'Shipment signals', kind: 'Function', description: 'Normalize the shipment risk score, filing state, and outreach count.', outputs: ['risk score', 'filing state', 'outreach count'] },
  { id: 'n5', label: 'Escalation decision', kind: 'Decision', description: 'Compare shipment risk against the ordinary threshold and apply the mandatory filing rule.', inputs: ['risk score', 'filing state'], outputs: ['escalate or monitor', 'decision reason'] },
  { id: 'p3', label: 'Outreach limit', kind: 'Constraint', description: 'Suppress shipper outreach once the allowed number of contacts is reached.', inputs: ['outreach count'], outputs: ['outreach allowed'] },
  { id: 'origin-desk', label: 'Origin desk task', kind: 'Effect', description: 'Preview a human escalation task and any shipper outreach. All preview effects are simulated.', inputs: ['decision outcome', 'outreach allowed'], outputs: ['effect receipt'] },
]);

const operationFields = new Map([
  ['set-threshold', 'threshold'],
  ['set-missing-isf-rule', 'missingIsfRule'],
  ['set-outreach-limit', 'outreachLimit'],
]);

export function revisionFor(program) {
  const semanticDefinition = JSON.stringify({ schema: 1, blocks, program });
  return 'ss-' + createHash('sha256').update(semanticDefinition).digest('hex').slice(0, 12);
}

export function validateProgram(program) {
  if (!program || typeof program !== 'object'
    || !Number.isFinite(program.threshold) || program.threshold < 0.50 || program.threshold > 0.80
    || typeof program.missingIsfRule !== 'boolean'
    || !Number.isInteger(program.outreachLimit) || program.outreachLimit < 0 || program.outreachLimit > 10) {
    throw new Error('Threshold must be 0.50–0.80, the filing rule must be on or off, and outreach must be a whole number from 0 to 10.');
  }
  return { threshold: program.threshold, missingIsfRule: program.missingIsfRule, outreachLimit: program.outreachLimit };
}

export function applyOperations(baseline, operations) {
  if (!Array.isArray(operations) || operations.length === 0 || operations.length > 3) throw new Error('Draft must have one to three typed edits.');
  const program = { ...baseline };
  const seen = new Set();
  for (const operation of operations) {
    const field = operationFields.get(operation?.op);
    if (!field || seen.has(field)) throw new Error('Draft contains an unknown or repeated edit.');
    seen.add(field);
    program[field] = field === 'missingIsfRule' ? operation.enabled : operation.value;
  }
  return validateProgram(program);
}

export function validateFixture(fixture) {
  if (!fixture || typeof fixture.id !== 'string' || !/^[a-z\d-]{1,55}$/i.test(fixture.id)
    || typeof fixture.label !== 'string' || !fixture.label.trim() || fixture.label.length > 100
    || !Number.isFinite(fixture.score) || fixture.score < 0 || fixture.score > 1
    || typeof fixture.missingIsf !== 'boolean' || !Number.isInteger(fixture.outreachCount)
    || fixture.outreachCount < 0 || fixture.outreachCount > 100) {
    throw new Error('Fixture must have a label, score in [0, 1], filing status, and valid outreach count.');
  }
  return { id: fixture.id, label: fixture.label.trim(), score: fixture.score, missingIsf: fixture.missingIsf, outreachCount: fixture.outreachCount };
}

export function compile(program) {
  const validated = validateProgram(program);
  return Object.freeze({
    revision: revisionFor(validated),
    decision: Object.freeze({ id: 'n5', threshold: validated.threshold, missingIsfRule: validated.missingIsfRule }),
    constraint: Object.freeze({ id: 'p3', outreachLimit: validated.outreachLimit }),
  });
}

export function evaluateDecision(ir, input) {
  if (!Number.isFinite(input?.score) || typeof input.missingIsf !== 'boolean') throw new Error('Decision input requires a finite score and filing status.');
  const required = input.missingIsf && ir.decision.missingIsfRule;
  const thresholdMet = input.score >= ir.decision.threshold;
  return {
    escalates: required || thresholdMet,
    authoritativeRule: required ? 'r1' : null,
    reason: required
      ? 'Missing filing requires human escalation.'
      : `Risk score ${input.score.toFixed(2)} ${thresholdMet ? 'meets' : 'is below'} the ${ir.decision.threshold.toFixed(2)} threshold.`,
  };
}

export function execute(ir, fixture) {
  const input = validateFixture(fixture);
  const { escalates, reason } = evaluateDecision(ir, input);
  const permitted = input.outreachCount < ir.constraint.outreachLimit;
  return {
    revision: ir.revision,
    outcome: escalates ? 'Escalate' : 'Monitor',
    reason,
    trace: [
      { blockId: 'shipment', label: 'Read shipment signals', detail: `Score ${input.score.toFixed(2)} · filing ${input.missingIsf ? 'missing' : 'present'} · ${input.outreachCount} prior contacts`, status: 'observed' },
      { blockId: 'n5', label: 'Evaluate escalation', detail: reason, status: escalates ? 'escalate' : 'monitor' },
      { blockId: 'p3', label: 'Check outreach allowance', detail: `${input.outreachCount} of ${ir.constraint.outreachLimit} contacts used.`, status: permitted ? 'allowed' : 'denied' },
      { blockId: 'origin-desk', label: 'Preview downstream actions', detail: `${escalates ? 'Origin-desk task simulated' : 'No origin-desk task'}. ${escalates && permitted ? 'Outreach simulated.' : 'No outreach simulated.'}`, status: 'simulated' },
    ],
    effects: [
      { label: 'Create origin-desk task', status: escalates ? 'simulated' : 'skipped' },
      { label: 'Contact shipper', status: escalates ? (permitted ? 'simulated' : 'blocked') : 'skipped' },
    ],
  };
}

export function compare(baseline, program, extraFixture, expectedThreshold) {
  const beforeIR = compile(baseline);
  const afterIR = compile(program);
  const examples = [...fixtures];
  if (extraFixture) {
    const extra = validateFixture(extraFixture);
    if (examples.some(fixture => fixture.id === extra.id)) throw new Error('The proposed fixture would replace a built-in check.');
    examples.push(extra);
  }
  const cases = examples.map(fixture => ({ fixture, before: execute(beforeIR, fixture), after: execute(afterIR, fixture) }));
  const filing = cases.find(item => item.fixture.id === 'missing-isf');
  const outreach = cases.find(item => item.fixture.id === 'outreach-cap');
  const targetThreshold = expectedThreshold ?? program.threshold;
  const ordinaryCases = cases.filter(item => !item.fixture.missingIsf);
  const checks = [
    { label: 'Expected threshold behavior', passed: program.threshold === targetThreshold && ordinaryCases.every(item => (item.after.outcome === 'Escalate') === (item.fixture.score >= targetThreshold)), detail: `Expected ${targetThreshold.toFixed(2)} · drafted ${program.threshold.toFixed(2)}. ${ordinaryCases.length} ordinary fixtures replayed.` },
    { label: 'Preserve mandatory filing escalation', passed: program.missingIsfRule && filing.after.outcome === 'Escalate', detail: `The missing-filing case ${filing.before.outcome.toLowerCase()}s before and ${filing.after.outcome.toLowerCase()}s after.` },
    { label: 'Preserve the outreach policy', passed: program.outreachLimit === baseline.outreachLimit && outreach.after.effects[1].status !== 'simulated', detail: `Limit ${baseline.outreachLimit} → ${program.outreachLimit}. Outreach is ${outreach.after.effects[1].status} in the exhausted-allowance fixture.` },
  ];
  if (beforeIR.revision === afterIR.revision) checks.unshift({ label: 'Draft changes the active rule', passed: false, detail: 'The proposed definition already matches the active revision.' });
  return { allowed: checks.every(check => check.passed), checks, cases };
}

export function savedDraft(prompt) {
  const broad = /\bbroad\b|remove (the )?(mandatory|missing|filing)/i.test(prompt);
  const requested = prompt.match(/\bto\s+(0\.\d+)\b/i);
  const threshold = requested ? Number(requested[1]) : 0.60;
  const operations = [{ op: 'set-threshold', value: threshold }];
  if (broad) operations.push({ op: 'set-missing-isf-rule', enabled: false });
  return {
    title: broad ? 'Lower threshold and remove filing override' : 'Lower ordinary escalation threshold',
    summary: broad ? 'This saved proposal also removes the mandatory filing rule. Replay checks whether the extra edit is acceptable.' : 'Tune the ordinary score threshold while preserving the mandatory filing rule and outreach policy.',
    operations,
    fixture: { id: 'agent-filing-case', label: 'Proposed check · filing missing below threshold', score: 0.39, missingIsf: true, outreachCount: 0 },
  };
}
