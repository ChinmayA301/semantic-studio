import Ajv from 'ajv';
import { interfaceSchema, interfaceIssues } from './interface';
import type { Bindings, JsonSchema, Workflow, WorkflowStep } from './types';
import { parseExpression } from '../core/expression';
import { validate as validateProgram } from '../compiler/validate';
const identifier = {
  type: 'string',
  pattern: '^[a-zA-Z_][a-zA-Z0-9_]*$',
  not: { enum: ['__proto__', 'constructor', 'prototype', 'input', 'output'] },
};
const jsonSchema = {
  type: 'object',
  required: ['type'],
  properties: { type: { const: 'object' } },
  additionalProperties: true,
};
const bindings = {
  type: 'object',
  propertyNames: {
    type: 'string',
    pattern: '^[a-zA-Z_][a-zA-Z0-9_]*$',
    not: { enum: ['__proto__', 'constructor', 'prototype'] },
  },
  additionalProperties: {
    oneOf: [
      {
        type: 'object',
        properties: {
          from: {
            type: 'string',
            pattern: '^(input|[a-zA-Z_][a-zA-Z0-9_]*)(\\.[a-zA-Z0-9_]+)*$',
          },
        },
        required: ['from'],
        additionalProperties: false,
      },
      {
        type: 'object',
        properties: { value: {} },
        required: ['value'],
        additionalProperties: false,
      },
    ],
  },
};
export const workflowSchema = {
  $id: 'studio-workflow.schema.json',
  type: 'object',
  additionalProperties: false,
  required: [
    'schemaVersion',
    'id',
    'version',
    'name',
    'intent',
    'inputSchema',
    'sampleInput',
    'maxConcurrency',
    'steps',
    'outputs',
  ],
  properties: {
    schemaVersion: { const: 'studio-workflow/1' },
    id: identifier,
    version: { type: 'integer', minimum: 1 },
    name: { type: 'string', minLength: 1 },
    intent: { type: 'string' },
    inputSchema: jsonSchema,
    sampleInput: { type: 'object' },
    maxConcurrency: { type: 'integer', minimum: 1, maximum: 4 },
    outputs: bindings,
    ui: interfaceSchema,
    steps: {
      type: 'array',
      minItems: 1,
      maxItems: 40,
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['id', 'name', 'kind', 'intent', 'dependsOn', 'inputs', 'outputSchema', 'config'],
        properties: {
          id: identifier,
          name: { type: 'string', minLength: 1 },
          kind: {
            enum: ['model', 'function', 'decision', 'effect', 'constraint'],
          },
          intent: { type: 'string' },
          dependsOn: { type: 'array', items: identifier, uniqueItems: true },
          inputs: bindings,
          outputSchema: jsonSchema,
          when: { type: 'string' },
          position: {
            type: 'object',
            properties: { x: { type: 'number' }, y: { type: 'number' } },
            required: ['x', 'y'],
            additionalProperties: false,
          },
          config: {
            type: 'object',
            additionalProperties: false,
            properties: {
              instruction: { type: 'string' },
              sampleOutput: { type: 'object' },
              tools: { type: 'array', items: identifier, uniqueItems: true },
              maxTurns: { type: 'integer', minimum: 1, maximum: 6 },
              expressions: {
                type: 'object',
                additionalProperties: { type: 'string' },
              },
              predicate: { type: 'string' },
              connectionId: identifier,
              program: { type: 'object' },
            },
          },
        },
      },
    },
  },
};
const ajv = new Ajv({ allErrors: true, strict: false, ownProperties: true });
const check = ajv.compile(workflowSchema);
export function assertSchema(schema: JsonSchema, value: unknown, label: string) {
  const check = ajv.compile(schema);
  if (!check(value)) throw new Error(`${label}: ${ajv.errorsText(check.errors)}`);
}
export function dependencies(step: WorkflowStep): string[] {
  return [
    ...new Set([
      ...step.dependsOn,
      ...Object.values(step.inputs).flatMap((b) =>
        'from' in b && b.from.split('.')[0] !== 'input' ? [b.from.split('.')[0]] : [],
      ),
    ]),
  ];
}
export function workflowIssues(raw: unknown): string[] {
  if (!check(raw)) return (check.errors ?? []).map((e) => `${e.instancePath || '/'} ${e.message}`);
  const w = raw as Workflow,
    errors: string[] = [],
    ids = new Set(w.steps.map((s) => s.id));
  errors.push(...interfaceIssues(w));
  if (ids.size !== w.steps.length) errors.push('Step IDs must be unique');
  const refs = (b: Bindings, label: string) =>
    Object.values(b).forEach((v) => {
      if ('from' in v) {
        const [root, ...path] = v.from.split('.');
        if (root !== 'input' && !ids.has(root)) errors.push(`${label}: unknown source ${root}`);
        if (path.some((p) => ['__proto__', 'constructor', 'prototype'].includes(p)))
          errors.push(`${label}: invalid path`);
        const schema =
          root === 'input' ? w.inputSchema : w.steps.find((s) => s.id === root)?.outputSchema;
        if (
          path[0] &&
          schema?.additionalProperties === false &&
          !Object.hasOwn(schema.properties ?? {}, path[0])
        )
          errors.push(`${label}: unknown output ${v.from}`);
      }
    });
  try {
    assertSchema(w.inputSchema, w.sampleInput, 'Sample input');
  } catch (e) {
    errors.push((e as Error).message);
  }
  for (const step of w.steps) {
    refs(step.inputs, step.id);
    try {
      ajv.compile(step.outputSchema);
      if (step.when) parseExpression(step.when);
      if (step.kind === 'model' && !step.config.instruction?.trim())
        throw new Error('Agent instruction is required');
      if (step.kind === 'effect' && !step.config.connectionId)
        throw new Error('Connection ID is required');
      if (step.kind === 'constraint') {
        if (!step.config.predicate) throw new Error('Constraint predicate is required');
        parseExpression(step.config.predicate);
      }
      if (step.kind === 'function' || step.kind === 'decision') {
        if (step.config.program) {
          const e = validateProgram(step.config.program);
          if (e.length) throw new Error(e.join('; '));
        } else {
          if (!step.config.expressions || !Object.keys(step.config.expressions).length)
            throw new Error('Expressions are required');
          Object.values(step.config.expressions).forEach(parseExpression);
        }
      }
      if (step.config.sampleOutput)
        assertSchema(step.outputSchema, step.config.sampleOutput, `${step.id} sample output`);
    } catch (e) {
      errors.push(`${step.id}: ${(e as Error).message}`);
    }
    for (const dep of dependencies(step))
      if (!ids.has(dep)) errors.push(`${step.id}: unknown dependency ${dep}`);
  }
  refs(w.outputs, 'Workflow output');
  const completed = new Set<string>();
  for (let i = 0; i < w.steps.length; i++)
    for (const s of w.steps)
      if (dependencies(s).every((id) => completed.has(id))) completed.add(s.id);
  if (completed.size !== w.steps.length)
    errors.push('Workflow has a cycle or unresolved dependency');
  return errors;
}
export function resolveBindings(
  bindings: Bindings,
  input: Record<string, unknown>,
  state: Record<string, Record<string, unknown>>,
) {
  return Object.fromEntries(
    Object.entries(bindings).map(([key, b]) => {
      if ('value' in b) return [key, structuredClone(b.value)];
      const [root, ...parts] = b.from.split('.');
      let value: any = root === 'input' ? input : state[root];
      for (const part of parts) {
        if (
          ['__proto__', 'prototype', 'constructor'].includes(part) ||
          value == null ||
          !Object.hasOwn(Object(value), part)
        )
          throw new Error(`Missing data at ${b.from}`);
        value = value[part];
      }
      if (value === undefined) throw new Error(`Missing data at ${b.from}`);
      return [key, structuredClone(value)];
    }),
  );
}
