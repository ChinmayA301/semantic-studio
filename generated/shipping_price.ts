// GENERATED. Edit the Semantic AST, not this file.
// semantic-program: shipping_price; version: 1; IR: 626f7800
import { assertValues, builtins, checkedNumber, mockClassify, normalizeInput } from '../src/core/value';
export function run(input: Record<string, any>): Record<string, unknown> {
  input = normalizeInput(input, {"weight":{"type":"Number"},"country":{"type":"Text"},"priority":{"type":"Boolean"}});
  assertValues(input, {"weight":{"type":"Number"},"country":{"type":"Text"},"priority":{"type":"Boolean"}}, 'input');
  const state: Record<string, Record<string, any>> = {};
  const forced = new Set<string>();
  {
    const v: Record<string, any> = { "weight": input["weight"] };
    const ready = Object.values(v).every(value => value !== undefined);
    if (ready) {
      try {
        if (true) {
          assertValues(v, {"weight":{"type":"Number"}}, "base_price");
          let out: Record<string, any> = {};
          // semantic-block: base_price
          // version: 1; function
          
          out = { "base": checkedNumber((v["weight"] * 2)) };
          assertValues(out, {"base":{"type":"Number"}}, "base_price.output");
          state["base_price"] = out;
        }
      } catch (error) { throw error; }
    }
  }
  {
    const v: Record<string, any> = { "base": state["base_price"]?.["base"], "country": input["country"], "priority": input["priority"] };
    const ready = Object.values(v).every(value => value !== undefined);
    if (ready) {
      try {
        if (true) {
          assertValues(v, {"base":{"type":"Number"},"country":{"type":"Text"},"priority":{"type":"Boolean"}}, "surcharges");
          let out: Record<string, any> = {};
          // semantic-block: surcharges
          // version: 1; function
          
          out = { "subtotal": checkedNumber((checkedNumber((v["base"] + ((v["country"] !== "US") ? 15 : 0))) + (v["priority"] ? 10 : 0))) };
          assertValues(out, {"subtotal":{"type":"Number"}}, "surcharges.output");
          state["surcharges"] = out;
        }
      } catch (error) { throw error; }
    }
  }
  {
    const v: Record<string, any> = { "subtotal": state["surcharges"]?.["subtotal"], "weight": input["weight"] };
    const ready = Object.values(v).every(value => value !== undefined);
    if (ready) {
      try {
        if (forced.has("heavy_parcel") || (v["weight"] > 20)) {
          assertValues(v, {"subtotal":{"type":"Number"},"weight":{"type":"Number"}}, "heavy_parcel");
          let out: Record<string, any> = {};
          // semantic-block: heavy_parcel
          // version: 1; function
          
          out = { "result": checkedNumber((v["subtotal"] + 12)) };
          assertValues(out, {"result":{"type":"Number"}}, "heavy_parcel.output");
          state["heavy_parcel"] = out;
        }
      } catch (error) { throw error; }
    }
  }
  {
    const v: Record<string, any> = { "subtotal": state["surcharges"]?.["subtotal"], "weight": input["weight"] };
    const ready = Object.values(v).every(value => value !== undefined);
    if (ready) {
      try {
        if (forced.has("standard_parcel") || (v["weight"] <= 20)) {
          assertValues(v, {"subtotal":{"type":"Number"},"weight":{"type":"Number"}}, "standard_parcel");
          let out: Record<string, any> = {};
          // semantic-block: standard_parcel
          // version: 1; function
          
          out = { "result": v["subtotal"] };
          assertValues(out, {"result":{"type":"Number"}}, "standard_parcel.output");
          state["standard_parcel"] = out;
        }
      } catch (error) { throw error; }
    }
  }
  const output: Record<string, unknown> = {};
  { const values = [state["heavy_parcel"]?.["result"], state["standard_parcel"]?.["result"]].filter(v => v !== undefined);
    if (values.length !== 1) throw new Error("Output result: expected one active source");
    output["result"] = values[0]; }
  return output;
}
