// GENERATED. Edit the Semantic AST, not this file.
// semantic-program: order_validation; version: 1; IR: b3eef920
import { assertValues, builtins, checkedNumber, mockClassify, normalizeInput } from '../src/core/value';
export function run(input: Record<string, any>): Record<string, unknown> {
  input = normalizeInput(input, {"items":{"type":"List","items":{"type":"Object","properties":{"sku":{"type":"Text"},"quantity":{"type":"Number"}}}},"payment_confirmed":{"type":"Boolean"},"address":{"type":"Text"}});
  assertValues(input, {"items":{"type":"List","items":{"type":"Object","properties":{"sku":{"type":"Text"},"quantity":{"type":"Number"}}}},"payment_confirmed":{"type":"Boolean"},"address":{"type":"Text"}}, 'input');
  const state: Record<string, Record<string, any>> = {};
  const forced = new Set<string>();
  {
    const v: Record<string, any> = { "items": input["items"] };
    const ready = Object.values(v).every(value => value !== undefined);
    if (ready) {
      try {
        if (true) {
          assertValues(v, {"items":{"type":"List","items":{"type":"Object","properties":{"sku":{"type":"Text"},"quantity":{"type":"Number"}}}}}, "count_items");
          let out: Record<string, any> = {};
          // semantic-block: count_items
          // version: 1; function
          
          out = { "count": builtins["length"](v["items"]) };
          assertValues(out, {"count":{"type":"Number"}}, "count_items.output");
          state["count_items"] = out;
        }
      } catch (error) { throw error; }
    }
  }
  {
    const v: Record<string, any> = { "count": state["count_items"]?.["count"], "payment_confirmed": input["payment_confirmed"], "address": input["address"] };
    const ready = Object.values(v).every(value => value !== undefined);
    if (ready) {
      try {
        if (true) {
          assertValues(v, {"count":{"type":"Number"},"payment_confirmed":{"type":"Boolean"},"address":{"type":"Text"}}, "validate_order");
          let out: Record<string, any> = {};
          // semantic-block: validate_order
          // version: 1; decision
          
          if ((v["count"] === 0)) { out = { "result": "invalid" }; }
          else if ((!v["payment_confirmed"])) { out = { "result": "payment_required" }; }
          else if ((builtins["length"](v["address"]) === 0)) { out = { "result": "address_required" }; }
          else { out = { "result": "valid" }; }
          assertValues(out, {"result":{"type":"Enum","values":["invalid","payment_required","address_required","valid"]}}, "validate_order.output");
          state["validate_order"] = out;
        }
      } catch (error) { throw error; }
    }
  }
  const output: Record<string, unknown> = {};
  { const values = [state["validate_order"]?.["result"]].filter(v => v !== undefined);
    if (values.length !== 1) throw new Error("Output result: expected one active source");
    output["result"] = values[0]; }
  return output;
}
