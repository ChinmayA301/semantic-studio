import { useEffect, useRef, useState } from 'react';
import {
  Braces,
  Code2,
  FileCode2,
  Folder,
  Hammer,
  Monitor,
  Terminal,
  Download,
} from 'lucide-react';
import type { Workflow, RunEvent } from './types';
import type { BuildEvent, ProjectFile } from './build-types';
import { workflowIssues } from './schema';
import './live-studio.css';

type Log = { source: string; time: number; message: string };
export function LiveStudio({
  workflow,
  onSave,
  locked,
  onEdit,
  onOpenWorkflow,
}: {
  workflow: Workflow;
  onSave: (w: Workflow) => boolean;
  locked: boolean;
  onEdit: () => void;
  onOpenWorkflow: (id: string) => void;
}) {
  const [files, setFiles] = useState<ProjectFile[]>([]),
    [selected, setSelected] = useState('workflow.json');
  const [draft, setDraft] = useState(JSON.stringify(workflow, null, 2)),
    [error, setError] = useState('');
  const [phase, setPhase] = useState('Ready to build'),
    [building, setBuilding] = useState(false);
  const [preview, setPreview] = useState<{
    url: string;
    id: string;
    version: number;
  } | null>(null);
  const [logs, setLogs] = useState<Log[]>([]),
    [command, setCommand] = useState(''),
    [follow, setFollow] = useState(true);
  const [running, setRunning] = useState(false),
    [revision, setRevision] = useState(0);
  const frame = useRef<HTMLIFrameElement>(null),
    consoleEnd = useRef<HTMLDivElement>(null);
  const dirty = draft !== JSON.stringify(workflow, null, 2),
    file = files.find((f) => f.path === selected);
  const stale = dirty || preview?.version !== workflow.version;
  useEffect(() => setDraft(JSON.stringify(workflow, null, 2)), [workflow]);
  useEffect(() => {
    const controller = new AbortController();
    let disposed = false;
    async function compile() {
      setBuilding(true);
      setError('');
      setPhase('Building');
      setFiles([]);
      setLogs([]);
      let terminal = false;
      try {
        const response = await fetch('/api/studio/build', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Studio-Client': 'workspace',
          },
          body: JSON.stringify({ workflow }),
          signal: controller.signal,
        });
        if (!response.ok) throw new Error((await response.json()).error);
        const reader = response.body!.getReader(),
          decoder = new TextDecoder();
        let buffer = '';
        const consume = (line: string) => {
          if (!line.trim() || disposed) return;
          const event = JSON.parse(line) as BuildEvent;
          setLogs((v) =>
            [
              ...v,
              {
                source: 'build',
                time: event.elapsedMs,
                message: event.message,
              },
            ].slice(-500),
          );
          if (event.file)
            setFiles((v) => [...v.filter((f) => f.path !== event.file!.path), event.file!]);
          if (event.type === 'build.failed') {
            terminal = true;
            throw new Error(event.message);
          }
          if (event.type === 'build.completed') {
            terminal = true;
            setPreview({
              id: event.buildId,
              url: event.previewUrl!,
              version: workflow.version,
            });
            setPhase('Compiled');
            setRunning(false);
          }
        };
        try {
          while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            buffer += decoder.decode(value, { stream: true });
            let i;
            while ((i = buffer.indexOf('\n')) >= 0) {
              consume(buffer.slice(0, i));
              buffer = buffer.slice(i + 1);
            }
          }
          if (buffer.trim()) consume(buffer);
          if (!terminal) throw new Error('Build stream ended early. Rebuild to try again.');
        } finally {
          await reader.cancel().catch(() => {});
        }
      } catch (e) {
        if (!disposed) {
          setError((e as Error).message);
          setPhase('Build failed');
        }
      } finally {
        if (!disposed) setBuilding(false);
      }
    }
    void compile();
    return () => {
      disposed = true;
      controller.abort();
    };
  }, [workflow, revision]);
  useEffect(() => {
    function receive(e: MessageEvent) {
      if (
        e.origin !== location.origin ||
        e.source !== frame.current?.contentWindow ||
        e.data?.buildId !== preview?.id
      )
        return;
      if (e.data.type === 'studio.ready') setPhase('Preview ready');
      if (e.data.type === 'studio.navigate') onOpenWorkflow(e.data.payload);
      if (e.data.type === 'studio.inspect') setSelected(`src/steps/${e.data.payload}.ts`);
      if (e.data.type === 'studio.run') {
        const event = e.data.payload as RunEvent;
        setLogs((v) =>
          [
            ...v,
            {
              source: event.mode,
              time: event.elapsedMs,
              message: event.message,
            },
          ].slice(-500),
        );
        if (event.type === 'run.started') {
          setRunning(true);
          setPhase('Running');
        }
        if (event.type === 'step.waiting') setPhase('Paused before step');
        if (event.type === 'step.started') setPhase('Running');
        if (['run.completed', 'run.failed', 'run.cancelled'].includes(event.type)) {
          setRunning(false);
          setPhase(
            event.type === 'run.completed'
              ? 'Run complete'
              : event.type === 'run.cancelled'
                ? 'Run stopped'
                : 'Run failed',
          );
        }
        if (event.stepId && follow) setSelected(`src/steps/${event.stepId}.ts`);
      }
    }
    window.addEventListener('message', receive);
    return () => window.removeEventListener('message', receive);
  }, [preview, follow]);
  useEffect(() => {
    frame.current?.contentWindow?.postMessage(
      {
        type: 'studio.select',
        buildId: preview?.id,
        stepId: file?.stepId ?? '',
      },
      location.origin,
    );
  }, [file, preview]);
  useEffect(() => {
    const pane = consoleEnd.current?.parentElement;
    if (pane) pane.scrollTop = pane.scrollHeight;
  }, [logs]);
  function apply() {
    try {
      const next = JSON.parse(draft);
      const issues = workflowIssues(next);
      if (issues.length) throw new Error(issues.slice(0, 5).join('\n'));
      if (!onSave(next)) throw new Error('This workflow could not be saved.');
      setError('');
    } catch (e) {
      setError((e as Error).message);
    }
  }
  function executeCommand() {
    const text = command.trim();
    setCommand('');
    if (text === 'clear') setLogs([]);
    else if (text === 'build' && !building && !running && !dirty) setRevision((v) => v + 1);
    else
      setLogs((v) => [
        ...v,
        {
          source: 'console',
          time: 0,
          message:
            text === 'help'
              ? 'Commands: build (saved workflow), clear, help. This console is not an OS shell.'
              : text === 'build'
                ? 'Finish the active run and apply or discard edits before rebuilding.'
                : `Unknown command: ${text}. Type help for commands.`,
        },
      ]);
  }
  function download() {
    const content = selected === 'workflow.json' ? draft : file?.content;
    if (content === undefined) return;
    const url = URL.createObjectURL(new Blob([content], { type: 'text/plain' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = selected.split('/').at(-1)!;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  return (
    <main className="live-studio">
      <header className="live-toolbar">
        <div>
          <h1>Live studio</h1>
          <p>
            {workflow.name} <span>Version {workflow.version}</span>
          </p>
        </div>
        <div className="live-actions">
          <span role="status" className="build-phase">
            {phase}
          </span>
          <button onClick={onEdit} disabled={running}>
            Edit with prompt or blocks
          </button>
          <button
            className="primary"
            disabled={building || running || dirty}
            onClick={() => setRevision((v) => v + 1)}
          >
            <Hammer size={15} />
            {building ? 'Building…' : 'Rebuild'}
          </button>
        </div>
      </header>
      {error && (
        <div className="live-error" role="alert">
          {error}
        </div>
      )}
      <div className="live-workbench">
        <aside className="live-files" aria-label="Project files">
          <h2>
            <Folder size={14} />
            Project files
          </h2>
          <button
            className={selected === 'workflow.json' ? 'selected' : ''}
            onClick={() => setSelected('workflow.json')}
          >
            <Braces size={14} />
            workflow.json
          </button>
          <p>Generated source</p>
          {files
            .filter(
              (f) =>
                f.path !== 'workflow.json' &&
                !f.path.startsWith('compiled/') &&
                !['app.js', 'app.css'].includes(f.path),
            )
            .map((f) => (
              <button
                key={f.path}
                className={selected === f.path ? 'selected' : ''}
                onClick={() => setSelected(f.path)}
                title={f.path}
              >
                <FileCode2 size={14} />
                <span>{f.path.replace('src/', '')}</span>
              </button>
            ))}
          <p>Compiled output</p>
          {files
            .filter((f) => f.path.startsWith('compiled/') || ['app.js', 'app.css'].includes(f.path))
            .map((f) => (
              <button
                key={f.path}
                className={selected === f.path ? 'selected' : ''}
                onClick={() => setSelected(f.path)}
                title={f.path}
              >
                <Code2 size={14} />
                <span>{f.path}</span>
              </button>
            ))}
        </aside>
        <section className="live-code" aria-label="Code editor">
          <div className="live-pane-title">
            <strong title={selected}>{selected}</strong>
            <button onClick={download} aria-label="Download selected file">
              <Download size={14} />
            </button>
          </div>
          <div className="live-code-info">
            {selected === 'workflow.json'
              ? 'Editable manifest · source of truth'
              : 'Generated from the manifest · read only'}
          </div>
          {selected === 'workflow.json' ? (
            <textarea
              className="manifest-editor"
              aria-label="Workflow manifest"
              spellCheck={false}
              value={draft}
              disabled={locked || running || building}
              onChange={(e) => setDraft(e.target.value)}
            />
          ) : (
            <pre className="source-code">
              <code>{file?.content ?? 'Source appears here as the build writes files.'}</code>
            </pre>
          )}
          <div className="live-code-footer">
            {selected === 'workflow.json' ? (
              <>
                <span>{dirty ? 'Unapplied changes' : 'Saved manifest'}</span>
                <button
                  disabled={!dirty || locked || building || running}
                  onClick={() => {
                    setDraft(JSON.stringify(workflow, null, 2));
                    setError('');
                  }}
                >
                  Discard
                </button>
                <button
                  className="primary"
                  disabled={!dirty || locked || building || running}
                  onClick={apply}
                >
                  Apply & build
                </button>
              </>
            ) : (
              <span>Change workflow.json or edit blocks to regenerate this file.</span>
            )}
          </div>
        </section>
        <section className="live-preview" aria-label="Frontend preview">
          <div className="live-pane-title">
            <strong>
              <Monitor size={15} />
              Working frontend
            </strong>
            <label>
              <input
                type="checkbox"
                checked={follow}
                onChange={(e) => setFollow(e.target.checked)}
              />
              Follow execution
            </label>
          </div>
          <div className="preview-version">
            {preview ? `Compiled version ${preview.version}` : 'Compiling the first preview'}
            {preview && stale ? ' · changes are not in this preview' : ''}
          </div>
          {preview ? (
            <iframe
              key={preview.id}
              ref={frame}
              src={preview.url}
              title="Compiled workflow application"
            />
          ) : (
            <div className="live-preview-empty">
              <Monitor size={32} />
              <h2>{error ? 'Preview could not build' : 'Your application is being compiled'}</h2>
              <p>
                {error
                  ? 'Correct the manifest and rebuild.'
                  : 'Source files and compiler output appear alongside this pane.'}
              </p>
            </div>
          )}
        </section>
        <section className="live-console" aria-label="Build and run console">
          <div className="live-pane-title">
            <strong>
              <Terminal size={15} />
              Build & run console
            </strong>
            <span>Actual events · seconds elapsed</span>
            <button onClick={() => setLogs([])}>Clear</button>
          </div>
          <div className="console-lines" tabIndex={0}>
            {logs.map((line, i) => (
              <div key={i}>
                <time>{(line.time / 1000).toFixed(2)}s</time>
                <span>{line.source}</span>
                <p>{line.message}</p>
              </div>
            ))}
            <div ref={consoleEnd} />
          </div>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              executeCommand();
            }}
          >
            <span aria-hidden="true">›</span>
            <input
              aria-label="Console command"
              value={command}
              onChange={(e) => setCommand(e.target.value)}
              placeholder="build, clear, help"
            />
            <button>Execute</button>
          </form>
        </section>
      </div>
    </main>
  );
}
