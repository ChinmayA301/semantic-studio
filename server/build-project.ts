import { randomUUID } from 'node:crypto';
import { mkdir, readFile, writeFile, rm } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { build, transform } from 'esbuild';
import type { Workflow } from '../src/workspace/types';
import type { BuildEvent, ProjectFile } from '../src/workspace/build-types';
import { workflowIssues } from '../src/workspace/schema';

// Only validated manifests enter these fixed templates. No submitted source is executed.
export const buildsDirectory = resolve(process.env.STUDIO_DATA_DIR || 'work/studio', 'builds');
export function projectSources(workflow: Workflow, buildId: string): ProjectFile[] {
  const { steps, ...rest } = workflow;
  return [
    {
      path: 'workflow.json',
      content: JSON.stringify(workflow, null, 2),
      generated: false,
    },
    ...steps.map((step) => ({
      path: `src/steps/${step.id}.ts`,
      stepId: step.id,
      generated: true,
      content: `// ${step.kind.toUpperCase()} block. Edit workflow.json to regenerate.\n// Runtime behavior is interpreted by the Studio runner.\nexport default ${JSON.stringify(step, null, 2)};\n`,
    })),
    {
      path: 'src/workflow.ts',
      generated: true,
      content:
        steps.map((step, i) => `import step${i} from './steps/${step.id}';`).join('\n') +
        `\nexport default {\n  ...${JSON.stringify(rest, null, 2)},\n  steps: [${steps.map((_, i) => `step${i}`).join(', ')}]\n};\n`,
    },
    {
      path: 'src/app.tsx',
      generated: true,
      content: `import React, { useState, useEffect } from 'react';
import { createRoot } from 'react-dom/client';
import { WorkflowApp } from '@studio/WorkflowApp';
import '@studio/styles';
import workflow from './workflow';
const buildId = ${JSON.stringify(buildId)};
function send(type: string, payload: unknown) {
  window.parent.postMessage({type, buildId, payload}, location.origin);
}
function App() {
  const [selected, setSelected] = useState('');
  useEffect(() => {
    const receive = (e: MessageEvent) => {
      if(e.origin !== location.origin || e.source !== window.parent || e.data?.buildId !== buildId) return;
      if(e.data.type === 'studio.select') setSelected(e.data.stepId);
    };
    window.addEventListener('message', receive);
    send('studio.ready', null);
    return () => window.removeEventListener('message', receive);
  }, []);
  return <WorkflowApp workflow={workflow as any} embedded livePreview highlightedStep={selected}
    onRunEvent={event => send('studio.run', event)}
    onInspectStep={stepId => send('studio.inspect', stepId)}
    onOpenWorkflow={workflowId => send('studio.navigate', workflowId)} />;
}
createRoot(document.getElementById('root')!).render(<App />);
`,
    },
    {
      path: 'index.html',
      generated: true,
      content:
        '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Semantic Studio · Live application</title><link rel="stylesheet" href="./app.css"></head><body><div id="root"></div><script src="./app.js" defer></script></body></html>',
    },
  ];
}
export async function buildProject(
  workflow: Workflow,
  emit: (e: BuildEvent) => void,
  signal: AbortSignal,
) {
  const id = randomUUID(),
    started = performance.now(),
    directory = join(buildsDirectory, id);
  const event = (type: BuildEvent['type'], message: string, extra: Partial<BuildEvent> = {}) =>
    emit({
      type,
      message,
      buildId: id,
      elapsedMs: Math.round(performance.now() - started),
      ...extra,
    });
  event('build.started', 'Validating workflow and interface bindings');
  try {
    const issues = workflowIssues(workflow);
    if (issues.length) throw new Error(issues.slice(0, 5).join('; '));
    signal.throwIfAborted();
    await mkdir(join(directory, 'src/steps'), { recursive: true });
    const sources = projectSources(workflow, id);
    for (const file of sources) {
      signal.throwIfAborted();
      await writeFile(join(directory, file.path), file.content);
      event('build.file', `Wrote ${file.path}`, { file });
      if (file.stepId) {
        event('build.compiling', `Compiling ${file.path}`, { file });
        const compiled = await transform(file.content, {
          loader: 'ts',
          format: 'esm',
          target: 'es2022',
        });
        const output = {
          path: `compiled/${file.stepId}.js`,
          content: compiled.code,
          stepId: file.stepId,
          generated: true,
        };
        await mkdir(join(directory, 'compiled'), { recursive: true });
        await writeFile(join(directory, output.path), output.content);
        event('build.file', `Compiled ${file.stepId}`, { file: output });
      }
    }
    event('build.compiling', 'Bundling the React frontend, components, and styles');
    const result = await build({
      entryPoints: [join(directory, 'src/app.tsx')],
      outfile: join(directory, 'app.js'),
      bundle: true,
      write: false,
      platform: 'browser',
      format: 'iife',
      target: 'es2022',
      jsx: 'automatic',
      minify: true,
      logLevel: 'silent',
      define: { 'process.env.NODE_ENV': '"production"' },
      alias: {
        '@studio/WorkflowApp': resolve('src/workspace/WorkflowApp.tsx'),
        '@studio/styles': resolve('src/styles.css'),
      },
      nodePaths: [resolve('node_modules')],
    });
    signal.throwIfAborted();
    for (const output of result.outputFiles ?? []) {
      await writeFile(output.path, output.contents);
      const name = output.path.endsWith('.css') ? 'app.css' : 'app.js';
      event('build.file', `Built ${name} · ${output.contents.length.toLocaleString()} bytes`, {
        file: { path: name, content: output.text, generated: true },
      });
    }
    event('build.completed', 'Frontend compiled. Preview is ready.', {
      previewUrl: `/api/studio/builds/${id}/index.html`,
    });
    return { id, directory };
  } catch (e) {
    await rm(directory, { recursive: true, force: true });
    event('build.failed', signal.aborted ? 'Build cancelled' : (e as Error).message);
    return null;
  }
}
export async function readBuildAsset(id: string, name: string) {
  if (!/^[a-f0-9-]{36}$/.test(id) || !['index.html', 'app.js', 'app.css'].includes(name))
    throw new Error('Unknown build asset');
  return readFile(join(buildsDirectory, id, name));
}
