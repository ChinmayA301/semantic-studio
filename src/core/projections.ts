import type { Program, Block, Port } from './types';
import { assertValid } from '../compiler/validate';
const j = (v: unknown) => JSON.stringify(v);
function portText(p: Port): string {
  if (p.type === 'Enum' && !p.nullable) return p.values!.map(j).join(' | ');
  if (Object.keys(p).length === 1) return p.type;
  return j(p);
}
function parsePort(s: string): Port {
  if (s.startsWith('{')) return JSON.parse(s);
  if (s.startsWith('"'))
    return { type: 'Enum', values: s.split(/\s+\|\s+/).map((x) => JSON.parse(x)) };
  return { type: s as Port['type'] };
}
export function toText(p: Program): string {
  const lines = [
    `PROGRAM ${p.id}`,
    `NAME ${j(p.name)}`,
    `DESCRIPTION ${j(p.description)}`,
    `VERSION ${p.version}`,
    `SCHEMA ${p.schemaVersion}`,
    `INPUT ${j(p.inputs)}`,
    `OUTPUT ${j(p.outputs)}`,
    `CONSTRAINTS ${j(p.constraints)}`,
    `TESTS ${j(p.evaluations)}`,
    '',
  ];
  for (const b of p.blocks) {
    lines.push(
      `${b.kind.toUpperCase()} ${b.id}`,
      `NAME ${j(b.name)}`,
      `VERSION ${b.version}`,
      `GROUP ${j(b.group)}`,
      `INTENT ${j(b.intent)}`,
      'INPUT',
    );
    for (const [k, v] of Object.entries(b.inputs)) lines.push(`  ${k}: ${portText(v)}`);
    lines.push('OUTPUT');
    for (const [k, v] of Object.entries(b.outputs)) lines.push(`  ${k}: ${portText(v)}`);
    lines.push(
      `BIND ${j(b.bindings)}`,
      `MUST ${j(b.constraints)}`,
      `EXAMPLES ${j(b.examples)}`,
      `TESTS ${j(b.evaluations)}`,
    );
    if (b.enabledWhen) lines.push(`ONLY WHEN ${b.enabledWhen}`);
    if (b.failure) lines.push(`ON FAILURE ${b.failure.route_to}`);
    if (b.position) lines.push(`POSITION ${j(b.position)}`);
    if (b.kind === 'decision') {
      lines.push(`DECIDE ${b.config.output}`);
      for (const r of b.config.rules)
        lines.push(r.when ? `WHEN ${r.when} THEN ${r.value}` : `OTHERWISE ${r.value}`);
    } else if (b.kind === 'function')
      for (const [k, v] of Object.entries(b.config.expressions)) lines.push(`LET ${k} = ${v}`);
    else if (b.kind === 'constraint')
      lines.push(
        `ASSERT ${b.config.predicate}`,
        `MESSAGE ${j(b.config.message)}`,
        `APPLIES TO ${j(b.config.appliesTo)}`,
      );
    else lines.push(`CONFIG ${j(b.config)}`);
    lines.push('END', '');
  }
  for (const e of p.edges)
    lines.push(`CONNECT ${e.id} ${e.from.block}.${e.from.output} -> ${e.to.block}.${e.to.input}`);
  return lines.join('\n') + '\n';
}
export function fromText(source: string): Program {
  if (source.length > 1_000_000) throw new Error('Semantic text exceeds 1 MB');
  const p: any = { blocks: [], edges: [] };
  let b: any = null,
    section = '';
  const set = (key: string, value: unknown) => {
    (b ?? p)[key] = value;
  };
  const lines = source.split('\n');
  for (let index = 0; index < lines.length; index++) {
    const raw = lines[index],
      line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    try {
      const header = /^(MODEL|FUNCTION|DECISION|EFFECT|CONSTRAINT) (\w+)$/.exec(line);
      if (header) {
        if (b) throw new Error('Missing END');
        b = { id: header[2], kind: header[1].toLowerCase(), inputs: {}, outputs: {}, config: {} };
        p.blocks.push(b);
        section = '';
        continue;
      }
      if (line === 'END') {
        if (!b) throw new Error('Unexpected END');
        b = null;
        section = '';
        continue;
      }
      if (b && (line === 'INPUT' || line === 'OUTPUT')) {
        section = line.toLowerCase() + 's';
        continue;
      }
      if (/^\s/.test(raw) && section && b) {
        const m = /^(\w+): (.+)$/.exec(line);
        if (!m) throw new Error('Expected name: Type');
        b[section][m[1]] = parsePort(m[2]);
        continue;
      }
      section = '';
      const space = line.indexOf(' '),
        key = space < 0 ? line : line.slice(0, space),
        value = line.slice(space + 1);
      if (key === 'PROGRAM') {
        p.id = value;
        continue;
      }
      if (key === 'SCHEMA') {
        p.schemaVersion = value;
        continue;
      }
      if (key === 'VERSION') {
        set('version', Number(value));
        continue;
      }
      const jsonKeys: Record<string, string> = {
        NAME: 'name',
        DESCRIPTION: 'description',
        GROUP: 'group',
        INTENT: 'intent',
        INPUT: 'inputs',
        OUTPUT: 'outputs',
        CONSTRAINTS: 'constraints',
        BIND: 'bindings',
        MUST: 'constraints',
        EXAMPLES: 'examples',
        TESTS: 'evaluations',
        POSITION: 'position',
        CONFIG: 'config',
      };
      if (jsonKeys[key]) {
        set(jsonKeys[key], JSON.parse(value));
        continue;
      }
      if (line.startsWith('ONLY WHEN ') && b) {
        b.enabledWhen = line.slice(10);
        continue;
      }
      if (line.startsWith('ON FAILURE ') && b) {
        b.failure = { route_to: line.slice(11) };
        continue;
      }
      if (key === 'DECIDE' && b) {
        b.config = { output: value, rules: [] };
        continue;
      }
      if (key === 'WHEN' && b) {
        const m = /^(.+) THEN (.+)$/.exec(value);
        if (!m) throw new Error('Expected WHEN expression THEN expression');
        b.config.rules.push({ when: m[1], value: m[2] });
        continue;
      }
      if (key === 'OTHERWISE' && b) {
        b.config.rules.push({ value });
        continue;
      }
      if (key === 'LET' && b) {
        const m = /^(\w+) = (.+)$/.exec(value);
        if (!m) throw new Error('Expected LET output = expression');
        b.config.expressions ??= {};
        b.config.expressions[m[1]] = m[2];
        continue;
      }
      if (key === 'ASSERT' && b) {
        b.config.predicate = value;
        continue;
      }
      if (key === 'MESSAGE' && b) {
        b.config.message = JSON.parse(value);
        continue;
      }
      if (line.startsWith('APPLIES TO ') && b) {
        b.config.appliesTo = JSON.parse(line.slice(11));
        continue;
      }
      if (key === 'CONNECT' && !b) {
        const m = /^(\w+) (\w+)\.(\w+) -> (\w+)\.(\w+)$/.exec(value);
        if (!m) throw new Error('Invalid connection');
        p.edges.push({
          id: m[1],
          from: { block: m[2], output: m[3] },
          to: { block: m[4], input: m[5] },
        });
        continue;
      }
      throw new Error(`Unknown directive ${key}`);
    } catch (e) {
      throw new Error(`Line ${index + 1}: ${(e as Error).message}`);
    }
  }
  if (b) throw new Error('Missing END');
  assertValid(p);
  return p;
}
