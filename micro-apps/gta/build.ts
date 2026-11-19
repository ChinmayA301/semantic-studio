import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import Ajv from 'ajv';
import standaloneCode from 'ajv/dist/standalone/index.js';
import type { Plugin } from 'vite';
import { eventEnvelope } from '../../experiments/event-behavior/decision';
import { creatorNews, creatorRecords } from './behavior';

const directory = fileURLToPath(new URL('.', import.meta.url));
const schemaList = [
  eventEnvelope,
  ...Object.values(creatorNews.events),
  ...Object.values(creatorRecords.events),
];

export async function buildGtaCreator() {
  // Compile contracts ahead of time so the embedded creator needs no runtime code generation.
  const ajv = new Ajv({ code: { source: true } });
  const names = Object.fromEntries(
    schemaList.map((schema, i) => {
      const id = 'creator-schema-' + i;
      ajv.addSchema(schema, id);
      return ['validate' + i, id];
    }),
  );
  const validators = standaloneCode(ajv, names);
  const bundle = await build({
    absWorkingDir: directory,
    entryPoints: ['app.ts'],
    bundle: true,
    write: false,
    minify: true,
    format: 'iife',
    platform: 'browser',
    loader: { '.jpg': 'dataurl' },
    plugins: [
      {
        name: 'precompile-studio-event-contracts',
        setup(plugin) {
          plugin.onResolve({ filter: /^\.\.\/\.\.\/src\/workspace\/schema$/ }, (args) =>
            args.importer.endsWith('/event-behavior/decision.ts')
              ? { path: 'assert-schema', namespace: 'creator' }
              : undefined,
          );
          plugin.onResolve({ filter: /^creator-validators$/ }, () => ({
            path: 'validators',
            namespace: 'creator',
          }));
          plugin.onLoad({ filter: /^validators$/, namespace: 'creator' }, () => ({
            contents: validators,
            resolveDir: directory,
          }));
          plugin.onLoad({ filter: /^assert-schema$/, namespace: 'creator' }, () => ({
            contents: `import * as validators from 'creator-validators';
          const signatures = ${JSON.stringify(schemaList.map((schema) => JSON.stringify(schema)))};
          export function assertSchema(schema, data) {
            const test = validators['validate' + signatures.indexOf(JSON.stringify(schema))];
            if (!test || !test(data)) throw new Error('Invalid creator event');
          }`,
          }));
        },
      },
    ],
  });
  const [page, css] = await Promise.all(
    ['index.html', 'app.css'].map((name) => readFile(new URL(name, import.meta.url), 'utf8')),
  );
  const script = bundle.outputFiles[0].text.replace(/<\/script/gi, '<\\/script');
  const html = page
    .replace('<!-- creator:style -->', () => '<style>' + css + '</style>')
    .replace('<!-- creator:script -->', () => '<script>' + script + '</script>');
  if (Buffer.byteLength(html) > 256 * 1024)
    throw new Error('Creator app exceeds the host HTML limit');
  return html;
}

export function gtaCreator(): Plugin {
  return {
    name: 'gta-creator',
    configureServer(server) {
      server.middlewares.use('/creator', async (req, res, next) => {
        if (req.url !== '/' && req.url !== '') return next();
        try {
          const html = await buildGtaCreator();
          res.setHeader('Content-Type', 'text/html; charset=utf-8');
          res.end(html);
        } catch (error) {
          next(error);
        }
      });
    },
    async generateBundle() {
      this.emitFile({
        type: 'asset',
        fileName: 'creator/index.html',
        source: await buildGtaCreator(),
      });
    },
  };
}

export async function exportGtaCreator() {
  await mkdir('work', { recursive: true });
  await writeFile('work/gta-creator.html', await buildGtaCreator());
  console.log('Wrote work/gta-creator.html');
}
