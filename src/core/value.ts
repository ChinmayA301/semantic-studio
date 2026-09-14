import type { Port, Values } from './types';
export const own = (value: object, key: string) => Object.prototype.hasOwnProperty.call(value, key);
export function assertValue(value: unknown, port: Port, path: string): void {
  if (value === null && port.nullable) return;
  let valid = false;
  switch (port.type) {
    case 'Text':
      valid = typeof value === 'string';
      break;
    case 'Enum':
      valid = typeof value === 'string' && !!port.values?.includes(value);
      break;
    case 'Number':
    case 'Money':
      valid = typeof value === 'number' && Number.isFinite(value);
      break;
    case 'Boolean':
      valid = typeof value === 'boolean';
      break;
    case 'List':
      valid = Array.isArray(value);
      if (valid && port.items)
        (value as unknown[]).forEach((v, i) => assertValue(v, port.items!, `${path}[${i}]`));
      break;
    case 'Object':
      valid = value !== null && typeof value === 'object' && !Array.isArray(value);
      if (valid && port.properties) assertValues(value as Values, port.properties, path);
      break;
  }
  if (!valid)
    throw new Error(
      `${path}: expected ${port.type}${port.nullable ? ' or null' : ''}, received ${JSON.stringify(value) ?? 'missing input'}`,
    );
}
export function assertValues(values: Values, ports: Record<string, Port>, path: string): void {
  if (!values || typeof values !== 'object' || Array.isArray(values))
    throw new Error(`${path}: expected object`);
  for (const [key, port] of Object.entries(ports))
    assertValue(own(values, key) ? values[key] : undefined, port, `${path}.${key}`);
}
export function mockClassify(
  value: unknown,
  labels: Record<string, string[]>,
  fallback: string,
): string {
  const request = String(value).toLowerCase();
  return (
    Object.entries(labels).find(([, words]) =>
      words.some((word) => request.includes(word.toLowerCase())),
    )?.[0] ?? fallback
  );
}
export function checkedNumber(value: number): number {
  if (!Number.isFinite(value))
    throw new Error('Non-finite arithmetic result (check division by zero)');
  return value;
}
export const builtins: Record<string, (...args: any[]) => any> = {
  abs: (x: number) => checkedNumber(Math.abs(x)),
  round: (x: number) => checkedNumber(Math.round(x)),
  min: (a: number, b: number) => Math.min(a, b),
  max: (a: number, b: number) => Math.max(a, b),
  text: (x: unknown) => String(x),
  length: (x: unknown[]) => x.length,
  lower: (x: string) => x.toLowerCase(),
  contains: (x: string, y: string) => x.includes(y),
};

export function normalizeInput(values: Values, ports: Record<string, Port>): Values {
  if (!values || typeof values !== 'object' || Array.isArray(values))
    throw new Error('input: expected object');
  const normalized = { ...values };
  for (const [key, port] of Object.entries(ports))
    if (!own(normalized, key) && port.nullable) normalized[key] = null;
  return normalized;
}
