import type { Port, Values } from './types';
import { builtins, checkedNumber, own } from './value';
export type Expr =
  | { kind: 'literal'; value: string | number | boolean | null }
  | { kind: 'variable'; name: string }
  | { kind: 'call'; name: string; args: Expr[] }
  | { kind: 'unary'; op: string; value: Expr }
  | { kind: 'binary'; op: string; left: Expr; right: Expr }
  | { kind: 'conditional'; test: Expr; yes: Expr; no: Expr };
const precedence: Record<string, number> = {
  '||': 1,
  '&&': 2,
  '==': 3,
  '!=': 3,
  '<': 4,
  '<=': 4,
  '>': 4,
  '>=': 4,
  '+': 5,
  '-': 5,
  '*': 6,
  '/': 6,
  '%': 6,
};
const forbidden = new Set([
  '__proto__',
  'constructor',
  'prototype',
  'eval',
  'Function',
  'globalThis',
  'process',
]);
export function parseExpression(source: string): Expr {
  if (!source.trim() || source.length > 4096)
    throw new Error('Expression must contain 1–4096 characters');
  const tokens: string[] = [];
  const lexer =
    /\s*(\d+(?:\.\d+)?|"(?:[^"\\]|\\.)*"|[A-Za-z_][A-Za-z0-9_]*|<=|>=|==|!=|&&|\|\||[()+\-*/%<>!?:,])/gy;
  let pos = 0;
  while (pos < source.length) {
    if (!source.slice(pos).trim()) break;
    lexer.lastIndex = pos;
    const m = lexer.exec(source);
    if (!m) throw new Error(`Unsupported expression syntax at ${source.slice(pos, pos + 24)}`);
    tokens.push(m[1]);
    pos = lexer.lastIndex;
  }
  if (tokens.length > 512) throw new Error('Expression too complex');
  let i = 0;
  const take = () => tokens[i++];
  const expect = (t: string) => {
    if (take() !== t) throw new Error(`Expected ${t}`);
  };
  function primary(): Expr {
    const t = take();
    if (!t) throw new Error('Incomplete expression');
    if (t === '!' || t === '-') return { kind: 'unary', op: t, value: primary() };
    if (t === '(') {
      const e = expression(0);
      expect(')');
      return e;
    }
    if (t[0] === '"' || /^\d/.test(t) || ['true', 'false', 'null'].includes(t))
      return { kind: 'literal', value: JSON.parse(t) };
    if (!/^[A-Za-z_]\w*$/.test(t) || forbidden.has(t))
      throw new Error(`Unsupported identifier ${t}`);
    if (tokens[i] === '(') {
      take();
      const args: Expr[] = [];
      if (tokens[i] !== ')') {
        do {
          args.push(expression(0));
          if (tokens[i] !== ',') break;
          take();
        } while (true);
      }
      expect(')');
      if (!own(builtins, t)) throw new Error(`Unknown builtin ${t}`);
      return { kind: 'call', name: t, args };
    }
    return { kind: 'variable', name: t };
  }
  function expression(min: number): Expr {
    let left = primary();
    while (tokens[i] in precedence && precedence[tokens[i]] >= min) {
      const op = take();
      left = { kind: 'binary', op, left, right: expression(precedence[op] + 1) };
    }
    if (min === 0 && tokens[i] === '?') {
      take();
      const yes = expression(0);
      expect(':');
      left = { kind: 'conditional', test: left, yes, no: expression(0) };
    }
    return left;
  }
  const result = expression(0);
  if (i !== tokens.length) throw new Error(`Unexpected token ${tokens[i]}`);
  return result;
}
export function evaluate(e: Expr, values: Values): any {
  switch (e.kind) {
    case 'literal':
      return e.value;
    case 'variable':
      if (!own(values, e.name)) throw new Error(`Missing expression input ${e.name}`);
      return values[e.name];
    case 'call':
      return builtins[e.name](...e.args.map((a) => evaluate(a, values)));
    case 'unary':
      return e.op === '!' ? !evaluate(e.value, values) : checkedNumber(-evaluate(e.value, values));
    case 'conditional':
      return evaluate(e.test, values) ? evaluate(e.yes, values) : evaluate(e.no, values);
    case 'binary': {
      const a = evaluate(e.left, values);
      if (e.op === '&&') return a && evaluate(e.right, values);
      if (e.op === '||') return a || evaluate(e.right, values);
      const b = evaluate(e.right, values);
      switch (e.op) {
        case '+':
          return checkedNumber(a + b);
        case '-':
          return checkedNumber(a - b);
        case '*':
          return checkedNumber(a * b);
        case '/':
          return checkedNumber(a / b);
        case '%':
          return checkedNumber(a % b);
        case '==':
          return a === b;
        case '!=':
          return a !== b;
        case '<':
          return a < b;
        case '<=':
          return a <= b;
        case '>':
          return a > b;
        case '>=':
          return a >= b;
      }
    }
  }
}
const numeric = (p: Port) => ['Number', 'Money'].includes(p.type);
export function compatible(from: Port, to: Port): boolean {
  if (from.nullable && !to.nullable) return false;
  if (from.type === 'Enum' && to.type === 'Text') return true;
  if (from.type !== to.type) return false;
  if (from.type === 'Enum') return !!from.values?.every((v) => to.values?.includes(v));
  if (from.type === 'List') return !to.items || (!!from.items && compatible(from.items, to.items));
  if (from.type === 'Object')
    return Object.entries(to.properties ?? {}).every(
      ([k, p]) => !!from.properties?.[k] && compatible(from.properties[k], p),
    );
  return true;
}
export function infer(e: Expr, scope: Record<string, Port>): Port {
  const check = (test: boolean, message: string) => {
    if (!test) throw new Error(message);
  };
  const bool = (p: Port) => check(p.type === 'Boolean', 'Expected Boolean expression');
  const number = (p: Port) => check(numeric(p), 'Expected numeric expression');
  switch (e.kind) {
    case 'literal':
      return e.value === null
        ? { type: 'Text', nullable: true }
        : typeof e.value === 'string'
          ? { type: 'Enum', values: [e.value] }
          : { type: typeof e.value === 'number' ? 'Number' : 'Boolean' };
    case 'variable':
      if (!own(scope, e.name)) throw new Error(`Unknown expression input ${e.name}`);
      return scope[e.name];
    case 'unary': {
      const p = infer(e.value, scope);
      if (e.op === '!') {
        bool(p);
        return { type: 'Boolean' };
      }
      number(p);
      return { ...p, nullable: false };
    }
    case 'binary': {
      const a = infer(e.left, scope),
        b = infer(e.right, scope);
      if (['&&', '||'].includes(e.op)) {
        bool(a);
        bool(b);
        return { type: 'Boolean' };
      }
      if (['==', '!='].includes(e.op)) {
        const isNull = (n: Expr) => n.kind === 'literal' && n.value === null;
        check(
          isNull(e.left) ||
            isNull(e.right) ||
            (numeric(a) && numeric(b)) ||
            a.type === b.type ||
            (['Text', 'Enum'].includes(a.type) && ['Text', 'Enum'].includes(b.type)),
          'Incompatible comparison',
        );
        return { type: 'Boolean' };
      }
      number(a);
      number(b);
      if (['<', '<=', '>', '>='].includes(e.op)) return { type: 'Boolean' };
      return {
        type:
          e.op === '/' || e.op === '%'
            ? 'Number'
            : a.type === 'Money' || b.type === 'Money'
              ? 'Money'
              : 'Number',
      };
    }
    case 'conditional': {
      bool(infer(e.test, scope));
      const a = infer(e.yes, scope),
        b = infer(e.no, scope);
      if (a.type === 'Enum' && b.type === 'Enum')
        return { type: 'Enum', values: [...new Set([...a.values!, ...b.values!])] };
      if (['Enum', 'Text'].includes(a.type) && ['Enum', 'Text'].includes(b.type))
        return { type: 'Text' };
      check(a.type === b.type, 'Conditional branches must have compatible types');
      return { ...a, nullable: a.nullable || b.nullable };
    }
    case 'call': {
      const args = e.args.map((a) => infer(a, scope));
      const arity = ['min', 'max', 'contains'].includes(e.name) ? 2 : 1;
      check(args.length === arity, `${e.name} expects ${arity} arguments`);
      if (['abs', 'round', 'min', 'max'].includes(e.name)) {
        args.forEach(number);
        return { ...args[0], nullable: false };
      }
      if (e.name === 'length') {
        check(['List', 'Text', 'Enum'].includes(args[0].type), 'length expects List or Text');
        return { type: 'Number' };
      }
      if (e.name === 'text') return { type: 'Text' };
      args.forEach((a) => check(['Text', 'Enum'].includes(a.type), `${e.name} expects Text`));
      return { type: e.name === 'contains' ? 'Boolean' : 'Text' };
    }
  }
}
export function emitExpression(e: Expr): string {
  switch (e.kind) {
    case 'literal':
      return JSON.stringify(e.value);
    case 'variable':
      return `v[${JSON.stringify(e.name)}]`;
    case 'call':
      return `builtins[${JSON.stringify(e.name)}](${e.args.map(emitExpression).join(', ')})`;
    case 'unary':
      return `(${e.op}${emitExpression(e.value)})`;
    case 'conditional':
      return `(${emitExpression(e.test)} ? ${emitExpression(e.yes)} : ${emitExpression(e.no)})`;
    case 'binary': {
      const s = `(${emitExpression(e.left)} ${e.op === '==' ? '===' : e.op === '!=' ? '!==' : e.op} ${emitExpression(e.right)})`;
      return ['+', '-', '*', '/', '%'].includes(e.op) ? `checkedNumber(${s})` : s;
    }
  }
}
