import { compileFromFile } from 'json-schema-to-typescript';
import { readFile, writeFile } from 'node:fs/promises';
for (const [schema, target] of [
  ['program', 'semantic'],
  ['trace', 'trace'],
] as const) {
  const source = await compileFromFile(`schema/${schema}.schema.json`, {
    bannerComment: '/* Generated from schema. Run npm run schema:types. Do not edit. */',
    style: { singleQuote: true },
    unreachableDefinitions: true,
  });
  const path = `src/core/${target}.generated.ts`;
  if (process.argv.includes('--check')) {
    if ((await readFile(path, 'utf8')) !== source) throw new Error(`Stale schema types: ${path}`);
  } else await writeFile(path, source);
}
