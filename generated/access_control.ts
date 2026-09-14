// GENERATED. Edit the Semantic AST, not this file.
// semantic-program: access_control; version: 1; IR: 4309c4e2
import { assertValues, builtins, checkedNumber, mockClassify, normalizeInput } from '../src/core/value';
export function run(input: Record<string, any>): Record<string, unknown> {
  input = normalizeInput(input, {"role":{"type":"Enum","values":["admin","editor","viewer","guest"]},"resource":{"type":"Enum","values":["article","settings"]},"account_active":{"type":"Boolean"}});
  assertValues(input, {"role":{"type":"Enum","values":["admin","editor","viewer","guest"]},"resource":{"type":"Enum","values":["article","settings"]},"account_active":{"type":"Boolean"}}, 'input');
  const state: Record<string, Record<string, any>> = {};
  const forced = new Set<string>();
  {
    const v: Record<string, any> = { "role": input["role"], "resource": input["resource"], "account_active": input["account_active"] };
    const ready = Object.values(v).every(value => value !== undefined);
    if (ready) {
      try {
        if (true) {
          assertValues(v, {"role":{"type":"Enum","values":["admin","editor","viewer","guest"]},"resource":{"type":"Enum","values":["article","settings"]},"account_active":{"type":"Boolean"}}, "access_policy");
          let out: Record<string, any> = {};
          // semantic-block: access_policy
          // version: 1; decision
          
          if ((!v["account_active"])) { out = { "permission": "deny" }; }
          else if ((v["role"] === "admin")) { out = { "permission": "allow" }; }
          else if (((v["role"] === "editor") && (v["resource"] === "article"))) { out = { "permission": "allow" }; }
          else if (((v["role"] === "viewer") && (v["resource"] === "article"))) { out = { "permission": "read_only" }; }
          else { out = { "permission": "deny" }; }
          assertValues(out, {"permission":{"type":"Enum","values":["allow","read_only","deny"]}}, "access_policy.output");
          state["access_policy"] = out;
        }
      } catch (error) { throw error; }
    }
  }
  {
    const v: Record<string, any> = { "permission": state["access_policy"]?.["permission"] };
    const ready = Object.values(v).every(value => value !== undefined);
    if (ready) {
      try {
        if (forced.has("deny_access") || (v["permission"] === "deny")) {
          assertValues(v, {"permission":{"type":"Enum","values":["allow","read_only","deny"]}}, "deny_access");
          let out: Record<string, any> = {};
          // semantic-block: deny_access
          // version: 1; function
          
          out = { "result": v["permission"] };
          assertValues(out, {"result":{"type":"Enum","values":["allow","read_only","deny"]}}, "deny_access.output");
          state["deny_access"] = out;
        }
      } catch (error) { throw error; }
    }
  }
  {
    const v: Record<string, any> = { "permission": state["access_policy"]?.["permission"], "account_active": input["account_active"] };
    const ready = Object.values(v).every(value => value !== undefined);
    if (ready) {
      try {
        if (forced.has("grant_access") || (v["permission"] !== "deny")) {
          assertValues(v, {"permission":{"type":"Enum","values":["allow","read_only","deny"]},"account_active":{"type":"Boolean"}}, "grant_access");
          let out: Record<string, any> = {};
          // semantic-block: grant_access
          // version: 1; function
          // semantic-block: active_account
          if (!(v["account_active"])) throw new Error("Constraint active_account: Only active accounts may receive access.");
          out = { "result": v["permission"] };
          assertValues(out, {"result":{"type":"Enum","values":["allow","read_only","deny"]}}, "grant_access.output");
          state["grant_access"] = out;
        }
      } catch (error) { throw error; }
    }
  }
  const output: Record<string, unknown> = {};
  { const values = [state["grant_access"]?.["result"], state["deny_access"]?.["result"]].filter(v => v !== undefined);
    if (values.length !== 1) throw new Error("Output result: expected one active source");
    output["result"] = values[0]; }
  return output;
}
