// GENERATED. Edit the Semantic AST, not this file.
// semantic-program: fizzbuzz; version: 1; IR: a7f29a2a
import { assertValues, builtins, checkedNumber, mockClassify, normalizeInput } from '../src/core/value';
export function run(input: Record<string, any>): Record<string, unknown> {
  input = normalizeInput(input, {"n":{"type":"Number"}});
  assertValues(input, {"n":{"type":"Number"}}, 'input');
  const state: Record<string, Record<string, any>> = {};
  const forced = new Set<string>();
  {
    const v: Record<string, any> = { "n": input["n"] };
    const ready = Object.values(v).every(value => value !== undefined);
    if (ready) {
      try {
        if (true) {
          assertValues(v, {"n":{"type":"Number"}}, "normalize_number");
          let out: Record<string, any> = {};
          // semantic-block: normalize_number
          // version: 1; function
          
          out = { "number": v["n"] };
          assertValues(out, {"number":{"type":"Number"}}, "normalize_number.output");
          state["normalize_number"] = out;
        }
      } catch (error) { throw error; }
    }
  }
  {
    const v: Record<string, any> = { "n": state["normalize_number"]?.["number"] };
    const ready = Object.values(v).every(value => value !== undefined);
    if (ready) {
      try {
        if (true) {
          assertValues(v, {"n":{"type":"Number"}}, "fizzbuzz");
          let out: Record<string, any> = {};
          // semantic-block: fizzbuzz
          // version: 1; decision
          
          if ((checkedNumber((v["n"] % 15)) === 0)) { out = { "result": "FizzBuzz" }; }
          else if ((checkedNumber((v["n"] % 3)) === 0)) { out = { "result": "Fizz" }; }
          else if ((checkedNumber((v["n"] % 5)) === 0)) { out = { "result": "Buzz" }; }
          else { out = { "result": builtins["text"](v["n"]) }; }
          assertValues(out, {"result":{"type":"Text"}}, "fizzbuzz.output");
          state["fizzbuzz"] = out;
        }
      } catch (error) { throw error; }
    }
  }
  const output: Record<string, unknown> = {};
  { const values = [state["fizzbuzz"]?.["result"]].filter(v => v !== undefined);
    if (values.length !== 1) throw new Error("Output result: expected one active source");
    output["result"] = values[0]; }
  return output;
}
