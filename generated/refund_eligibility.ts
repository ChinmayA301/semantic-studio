// GENERATED. Edit the Semantic AST, not this file.
// semantic-program: refund_eligibility; version: 1; IR: 849373e0
import { assertValues, builtins, checkedNumber, mockClassify, normalizeInput } from '../src/core/value';
export function run(input: Record<string, any>): Record<string, unknown> {
  input = normalizeInput(input, {"purchase_days_ago":{"type":"Number"},"item_condition":{"type":"Enum","values":["unopened","opened","damaged"]},"price":{"type":"Money"},"customer_tier":{"type":"Enum","values":["standard","premium"]}});
  assertValues(input, {"purchase_days_ago":{"type":"Number"},"item_condition":{"type":"Enum","values":["unopened","opened","damaged"]},"price":{"type":"Money"},"customer_tier":{"type":"Enum","values":["standard","premium"]}}, 'input');
  const state: Record<string, Record<string, any>> = {};
  const forced = new Set<string>();
  {
    const v: Record<string, any> = { "purchase_days_ago": input["purchase_days_ago"] };
    const ready = Object.values(v).every(value => value !== undefined);
    if (ready) {
      try {
        if (true) {
          assertValues(v, {"purchase_days_ago":{"type":"Number"}}, "return_window");
          let out: Record<string, any> = {};
          // semantic-block: return_window
          // version: 1; decision
          
          if ((v["purchase_days_ago"] > 30)) { out = { "gate": "reject" }; }
          else { out = { "gate": "inspect" }; }
          assertValues(out, {"gate":{"type":"Enum","values":["reject","inspect"]}}, "return_window.output");
          state["return_window"] = out;
        }
      } catch (error) { throw error; }
    }
  }
  {
    const v: Record<string, any> = { "gate": state["return_window"]?.["gate"] };
    const ready = Object.values(v).every(value => value !== undefined);
    if (ready) {
      try {
        if (forced.has("expired_return") || (v["gate"] === "reject")) {
          assertValues(v, {"gate":{"type":"Enum","values":["reject","inspect"]}}, "expired_return");
          let out: Record<string, any> = {};
          // semantic-block: expired_return
          // version: 1; function
          
          out = { "result": "reject" };
          assertValues(out, {"result":{"type":"Enum","values":["reject","human_review","approve"]}}, "expired_return.output");
          state["expired_return"] = out;
        }
      } catch (error) { throw error; }
    }
  }
  {
    const v: Record<string, any> = { "gate": state["return_window"]?.["gate"], "item_condition": input["item_condition"], "price": input["price"], "customer_tier": input["customer_tier"] };
    const ready = Object.values(v).every(value => value !== undefined);
    if (ready) {
      try {
        if (forced.has("inspect_refund") || (v["gate"] === "inspect")) {
          assertValues(v, {"gate":{"type":"Enum","values":["reject","inspect"]},"item_condition":{"type":"Enum","values":["unopened","opened","damaged"]},"price":{"type":"Money"},"customer_tier":{"type":"Enum","values":["standard","premium"]}}, "inspect_refund");
          let out: Record<string, any> = {};
          // semantic-block: inspect_refund
          // version: 1; decision
          // semantic-block: nonnegative_price
          if (!((v["price"] >= 0))) throw new Error("Constraint nonnegative_price: Price cannot be negative.");
          if ((v["item_condition"] === "damaged")) { out = { "result": "human_review" }; }
          else if ((v["price"] > 500)) { out = { "result": "human_review" }; }
          else if ((v["customer_tier"] === "premium")) { out = { "result": "approve" }; }
          else if ((v["item_condition"] === "unopened")) { out = { "result": "approve" }; }
          else { out = { "result": "reject" }; }
          assertValues(out, {"result":{"type":"Enum","values":["reject","human_review","approve"]}}, "inspect_refund.output");
          state["inspect_refund"] = out;
        }
      } catch (error) { throw error; }
    }
  }
  const output: Record<string, unknown> = {};
  { const values = [state["inspect_refund"]?.["result"], state["expired_return"]?.["result"]].filter(v => v !== undefined);
    if (values.length !== 1) throw new Error("Output result: expected one active source");
    output["result"] = values[0]; }
  return output;
}
