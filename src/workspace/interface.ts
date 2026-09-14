import type { Workflow, JsonSchema } from './types';
export type InterfaceField = {
  key: string;
  label: string;
  widget: 'text' | 'textarea' | 'number' | 'checkbox' | 'select' | 'json';
  help?: string;
};
export type InterfaceOutput = {
  key: string;
  label: string;
  widget: 'text' | 'json' | 'table' | 'meeting' | 'tasks' | 'metric';
};
export type InterfaceSpec = {
  title: string;
  description: string;
  submitLabel: string;
  fields: InterfaceField[];
  outputs: InterfaceOutput[];
  followUp?: {
    workflowId: string;
    label: string;
    bindings: Record<string, string>;
  };
};
export function titleCase(value: string) {
  return value.replaceAll('_', ' ').replace(/^./, (x) => x.toUpperCase());
}
export function inferInterface(w: Workflow): InterfaceSpec {
  return {
    title: w.name,
    description: w.intent,
    submitLabel: 'Run workflow',
    fields: Object.entries(w.inputSchema.properties ?? {}).map(([key, schema]) => {
      const s = schema as JsonSchema;
      return {
        key,
        label: titleCase(key),
        widget:
          s.enum && s.type === 'string'
            ? 'select'
            : s.type === 'boolean'
              ? 'checkbox'
              : s.type === 'number' || s.type === 'integer'
                ? 'number'
                : s.type === 'object' || s.type === 'array'
                  ? 'json'
                  : String(w.sampleInput[key] ?? '').length > 100
                    ? 'textarea'
                    : 'text',
      };
    }),
    outputs: Object.keys(w.outputs).map((key) => ({
      key,
      label: titleCase(key),
      widget: 'json',
    })),
  };
}
export function interfaceSpec(w: Workflow): InterfaceSpec {
  return w.ui ?? inferInterface(w);
}
export function bindFollowUp(bindings: Record<string, string>, output: Record<string, unknown>) {
  return Object.fromEntries(
    Object.entries(bindings).map(([key, path]) => {
      let v: any = output;
      for (const part of path.split('.')) {
        if (
          ['__proto__', 'constructor', 'prototype'].includes(part) ||
          v == null ||
          !Object.hasOwn(Object(v), part)
        )
          throw new Error(`Follow-up data missing: ${path}`);
        v = v[part];
      }
      return [key, structuredClone(v)];
    }),
  );
}
export function calendarFile(event: Record<string, any>, now = new Date()): string {
  const escape = (s: unknown) =>
    String(s ?? '')
      .replace(/\\/g, '\\\\')
      .replace(/\r?\n/g, '\\n')
      .replace(/;/g, '\\;')
      .replace(/,/g, '\\,');
  const date = (s: unknown) => {
    const d = new Date(String(s));
    if (!Number.isFinite(d.getTime())) throw new Error('Meeting needs valid start and end dates');
    return d
      .toISOString()
      .replace(/[-:]/g, '')
      .replace(/\.\d{3}/, '');
  };
  if (new Date(event.end).getTime() <= new Date(event.start).getTime())
    throw new Error('Meeting end must be after its start');
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Semantic Studio//Workflow App//EN',
    'BEGIN:VEVENT',
    `UID:${escape(event.id ?? 'meeting')}@semantic-studio.local`,
    `DTSTAMP:${date(now.toISOString())}`,
    `DTSTART:${date(event.start)}`,
    `DTEND:${date(event.end)}`,
    `SUMMARY:${escape(event.title)}`,
    `DESCRIPTION:${escape(event.agenda ?? event.description ?? '')}`,
    'END:VEVENT',
    'END:VCALENDAR',
  ];
  return (
    lines
      .map((line) => {
        const chunks: string[] = [];
        let current = '';
        for (const char of line) {
          if (new TextEncoder().encode(current + char).length > 73) {
            chunks.push(current);
            current = ' ' + char;
          } else current += char;
        }
        chunks.push(current);
        return chunks.join('\r\n');
      })
      .join('\r\n') + '\r\n'
  );
}
export const interfaceSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['title', 'description', 'submitLabel', 'fields', 'outputs'],
  properties: {
    title: { type: 'string', minLength: 1 },
    description: { type: 'string' },
    submitLabel: { type: 'string', minLength: 1 },
    fields: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['key', 'label', 'widget'],
        properties: {
          key: { type: 'string' },
          label: { type: 'string' },
          widget: {
            enum: ['text', 'textarea', 'number', 'checkbox', 'select', 'json'],
          },
          help: { type: 'string' },
        },
      },
    },
    outputs: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['key', 'label', 'widget'],
        properties: {
          key: { type: 'string' },
          label: { type: 'string' },
          widget: {
            enum: ['text', 'json', 'table', 'meeting', 'tasks', 'metric'],
          },
        },
      },
    },
    followUp: {
      type: 'object',
      additionalProperties: false,
      required: ['workflowId', 'label', 'bindings'],
      properties: {
        workflowId: { type: 'string', pattern: '^[a-zA-Z_][a-zA-Z0-9_]*$' },
        label: { type: 'string', minLength: 1 },
        bindings: {
          type: 'object',
          additionalProperties: {
            type: 'string',
            pattern: '^[a-zA-Z_][a-zA-Z0-9_]*(\\.[a-zA-Z0-9_]+)*$',
          },
        },
      },
    },
  },
};
export function interfaceIssues(w: Workflow): string[] {
  if (!w.ui) return [];
  const errors: string[] = [];
  for (const [field, allowed] of [
    ['fields', Object.keys(w.inputSchema.properties ?? {})],
    ['outputs', Object.keys(w.outputs)],
  ] as const) {
    const keys = w.ui[field].map((f) => f.key);
    if (new Set(keys).size !== keys.length) errors.push(`Interface ${field} keys must be unique`);
    for (const key of keys)
      if (!allowed.includes(key)) errors.push(`Interface ${field}: unknown binding ${key}`);
  }
  for (const key of w.inputSchema.required ?? [])
    if (!w.ui.fields.some((f) => f.key === key))
      errors.push(`Interface is missing required input ${key}`);
  for (const f of w.ui.fields) {
    const s = w.inputSchema.properties?.[f.key];
    if (!s) continue;
    const expected =
      f.widget === 'checkbox'
        ? ['boolean']
        : f.widget === 'number'
          ? ['number', 'integer']
          : f.widget === 'json'
            ? ['object', 'array']
            : ['string'];
    if (!expected.includes(s.type))
      errors.push(`Interface ${f.key}: ${f.widget} does not match ${s.type}`);
    if (f.widget === 'select' && !Array.isArray(s.enum))
      errors.push(`Interface ${f.key}: select requires enum values`);
  }
  for (const path of Object.values(w.ui.followUp?.bindings ?? {}))
    if (
      !Object.hasOwn(w.outputs, path.split('.')[0]) ||
      path.split('.').some((p) => ['__proto__', 'prototype', 'constructor'].includes(p))
    )
      errors.push(`Interface follow-up: invalid output ${path}`);
  return errors;
}
