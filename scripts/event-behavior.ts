import { runReferenceCases } from '../experiments/event-behavior/examples';

const decisions = runReferenceCases();
console.log(JSON.stringify(decisions, null, 2));
if (decisions.some((decision) => decision.status !== 'accepted')) process.exitCode = 1;
