import type { Block, Port, Program } from '../core/types';
import type { Expr } from '../core/expression';
export type Read = {
  input: string;
  source: { kind: 'input'; key: string } | { kind: 'state'; block: string; port: string };
};
export type Operation =
  | { op: 'compute'; expressions: Record<string, Expr> }
  | { op: 'choose'; output: string; rules: { when?: Expr; source?: string; value: Expr }[] }
  | { op: 'simulate'; effect: string; payload: Record<string, Expr> }
  | { op: 'model'; config: Extract<Block, { kind: 'model' }>['config'] };
export type Check = {
  id: string;
  version: number;
  predicate: Expr;
  source: string;
  message: string;
};
export type Step = {
  id: string;
  version: number;
  kind: Exclude<Block['kind'], 'constraint'>;
  reads: Read[];
  writes: string[];
  inputSchema: Record<string, Port>;
  outputSchema: Record<string, Port>;
  guard?: Expr;
  guardSource?: string;
  failureTarget?: string;
  onlyOnFailure: boolean;
  checks: Check[];
  operation: Operation;
};
export type IR = {
  format: 'semantic-ir/1';
  programId: string;
  programVersion: number;
  hash: string;
  inputs: Program['inputs'];
  outputs: Program['outputs'];
  steps: Step[];
};
