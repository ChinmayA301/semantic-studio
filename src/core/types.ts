import type { SemanticProgram } from './semantic.generated';
export type Program = SemanticProgram;
export type Block = Program['blocks'][number];
export type Port = Program['inputs'][string];
export type Evaluation = Program['evaluations'][number];
export type Edge = Program['edges'][number];
export type Values = Record<string, unknown>;
export type { ExecutionTrace as Trace } from './trace.generated';
