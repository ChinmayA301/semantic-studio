/* Generated from schema. Run npm run schema:types. Do not edit. */

export interface ExecutionTrace {
  programId: string;
  programVersion: number;
  irHash: string;
  input: {
    [k: string]: unknown;
  };
  output: {
    [k: string]: unknown;
  };
  status: 'completed' | 'failed';
  events: {
    blockId: string;
    blockVersion: number;
    kind: 'function' | 'decision' | 'effect' | 'model' | 'constraint';
    status: 'executed' | 'skipped' | 'failed';
    input: {
      [k: string]: unknown;
    };
    output: {
      [k: string]: unknown;
    };
    reason: string;
    latencyMs: number;
    mode: 'mock-model' | 'deterministic';
    checks: {
      constraintId: string;
      passed: boolean;
      message: string;
    }[];
    provenance: {
      [k: string]: string;
    };
    testStatus: string;
  }[];
  error?: string;
  outputOrigins: {
    [k: string]: string;
  };
}
