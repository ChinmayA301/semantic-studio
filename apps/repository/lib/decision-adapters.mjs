import { results } from "../public/decision-model.js";

export function adapters(id, g) {
  const root = "./semantic-studio/" + id;
  return [
    "import {decide} from '" +
      root +
      "/decision.mjs'\nimport bindings from '" +
      root +
      "/bindings.json' with {type:'json'}\nexport function evaluatePolicy(input) {\n  const {result, trace} = decide(input)\n  const hit = trace.find(step => step.hit)\n  const decision = (hit ? bindings.nodes[hit.index] : bindings.nodes.at(-1)).id\n  return {result, decision}\n}\n",
    "import {test} from 'node:test'\nimport assert from 'node:assert/strict'\nimport {evaluatePolicy} from './studio-policy.mjs'\nimport cases from '" +
      root +
      "/checks.json' with {type:'json'}\nconst branches = " +
      JSON.stringify(results(g).map((r) => r.node)) +
      "\ncases.forEach(({input, expected}, i) => test('Policy case ' + (i+1), () => {\n  assert.deepEqual(evaluatePolicy(input), {result: expected, decision: branches[i]})\n}))\ntest('Incomplete input is rejected', () => assert.throws(() => evaluatePolicy({})))\n",
  ];
}
