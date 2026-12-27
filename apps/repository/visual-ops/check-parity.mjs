import { compile, evaluateDecision, initial } from '../lib/intent.mjs';

let input = '';
for await (const chunk of process.stdin) input += chunk;
const { shipments, observations } = JSON.parse(input);
const baseline = compile(initial);
let mismatches = 0;
for (const item of observations) {
  const result = evaluateDecision(baseline, item.input);
  if (item.threshold !== baseline.decision.threshold
      || item.escalates !== result.escalates
      || item.authoritativeRule !== result.authoritativeRule) mismatches += 1;
}
console.log(JSON.stringify({
  shipments,
  decisionEvaluations: observations.length,
  matches: observations.length - mismatches,
  mismatches,
  revision: baseline.revision,
}, null, 2));
if (!observations.length || mismatches) process.exitCode = 1;
