import { useEffect, useRef, useState } from 'react';
import {
  CalendarDays,
  Check,
  CheckCircle2,
  ArrowRight,
  Download,
  Play,
  Square,
  ListTodo,
  Mail,
  ChevronLeft,
} from 'lucide-react';
import type { Workflow, RunMode, RunEvent, RunRecord } from './types';
import { interfaceSpec, calendarFile, bindFollowUp } from './interface';
import { assertSchema, workflowIssues } from './schema';
import { streamRun } from './run-client';
import { saveRunHistory } from './run-history';
import './app-interface.css';
import { partialOutputs, stepStatus } from './runtime-view';
function download(name: string, contents: string, type = 'application/json') {
  const url = URL.createObjectURL(new Blob([contents], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
export function WorkflowApp({
  workflow,
  embedded = false,
  livePreview = false,
  highlightedStep,
  onRunEvent,
  onInspectStep,
  onOpenWorkflow,
}: {
  workflow: Workflow;
  embedded?: boolean;
  livePreview?: boolean;
  highlightedStep?: string;
  onRunEvent?: (event: RunEvent) => void;
  onInspectStep?: (id: string) => void;
  onOpenWorkflow?: (id: string) => void;
}) {
  const spec = interfaceSpec(workflow),
    [input, setInput] = useState<Record<string, unknown>>(() => {
      try {
        const raw = sessionStorage.getItem(`studio.app-input.${workflow.id}`);
        return { ...workflow.sampleInput, ...(raw ? JSON.parse(raw) : {}) };
      } catch {
        return structuredClone(workflow.sampleInput);
      }
    }),
    [mode, setMode] = useState<RunMode>('demo'),
    [events, setEvents] = useState<RunEvent[]>([]),
    [running, setRunning] = useState(false),
    [guided, setGuided] = useState(livePreview),
    [advancing, setAdvancing] = useState(false),
    [historyId, setHistoryId] = useState(''),
    [error, setError] = useState(''),
    [draftErrors, setDraftErrors] = useState<Record<string, string>>({});
  const resultsRef = useRef<HTMLElement | null>(null);
  const controller = useRef<AbortController | null>(null);
  useEffect(() => () => controller.current?.abort(), []);
  useEffect(() => {
    if (highlightedStep)
      document.getElementById(`runtime-${highlightedStep}`)?.scrollIntoView({ block: 'nearest' });
  }, [highlightedStep]);
  const output = events.find((e) => e.type === 'run.completed')?.data as
      Record<string, unknown> | undefined,
    failed = events.find((e) => e.type === 'run.failed' || e.type === 'run.cancelled'),
    complete = events.filter((e) => e.type === 'step.output').length;
  const visibleOutput = output ?? partialOutputs(workflow, events);
  const waiting = running
    ? workflow.steps.find((s) => stepStatus(s.id, events) === 'Ready')
    : undefined;
  async function advance() {
    setAdvancing(true);
    try {
      const response = await fetch('/api/studio/continue', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Studio-Client': 'workspace',
        },
        body: JSON.stringify({ runId: events[0]?.runId }),
      });
      if (!response.ok) throw new Error((await response.json()).error);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setAdvancing(false);
    }
  }
  async function run() {
    setError('');
    setEvents([]);
    setHistoryId('');
    try {
      if (Object.values(draftErrors).some(Boolean))
        throw new Error('Correct the highlighted JSON fields before running');
      assertSchema(workflow.inputSchema, input, 'Form input');
    } catch (e) {
      setError((e as Error).message);
      return;
    }
    setRunning(true);
    controller.current = new AbortController();
    const record: RunRecord = {
      id: crypto.randomUUID(),
      workflow: structuredClone(workflow),
      mode,
      source: 'app',
      events: [],
      startedAt: new Date().toISOString(),
    };
    try {
      await streamRun(
        workflow,
        input,
        mode,
        (e) => {
          onRunEvent?.(e);
          record.id = e.runId;
          record.events.push(e);
          setEvents((v) => [...v, e]);
          if (e.type === 'run.completed') requestAnimationFrame(() => resultsRef.current?.focus());
        },
        controller.current.signal,
        guided,
      );
    } catch (e) {
      const stopped = controller.current.signal.aborted;
      record.events.push({
        runId: record.id,
        sequence: record.events.length + 1,
        at: new Date().toISOString(),
        elapsedMs: Date.now() - Date.parse(record.startedAt),
        type: stopped ? 'run.cancelled' : 'run.failed',
        message: stopped
          ? 'Run stopped. An external action may already have completed.'
          : (e as Error).message,
        mode,
      });
      const terminal = record.events.at(-1)!;
      setEvents((v) => [...v, terminal]);
      onRunEvent?.(terminal);
      setError(
        stopped
          ? 'Run stopped. An external action may already have completed.'
          : (e as Error).message,
      );
    } finally {
      setRunning(false);
      try {
        saveRunHistory(record);
        setHistoryId(record.id);
      } catch {
        setError(
          'The run finished, but browser storage could not save its history. Download the output data to preserve it.',
        );
      }
    }
  }
  function next() {
    try {
      const follow = spec.followUp!;
      const nextInput = bindFollowUp(follow.bindings, output!);
      const all = JSON.parse(localStorage.getItem('studio.workflows.v2') || '[]') as Workflow[];
      if (!all.some((w) => w.id === follow.workflowId))
        throw new Error('Import the linked workflow into this browser first');
      sessionStorage.setItem(`studio.app-input.${follow.workflowId}`, JSON.stringify(nextInput));
      if (onOpenWorkflow) onOpenWorkflow(follow.workflowId);
      else location.href = `/app/${encodeURIComponent(follow.workflowId)}`;
    } catch (e) {
      setError((e as Error).message);
    }
  }
  return (
    <div
      className={`workflow-app ${embedded ? 'embedded-app' : ''} ${livePreview ? 'live-app' : ''}`}
    >
      {!embedded && (
        <header className="generated-app-nav">
          <a href="/">
            <ChevronLeft size={15} />
            Semantic Studio
          </a>
          <span>Workflow application</span>
          <button
            onClick={() => download(`${workflow.id}.app.json`, JSON.stringify(workflow, null, 2))}
          >
            <Download size={14} />
            Export app
          </button>
        </header>
      )}
      <div className="generated-app-body">
        <header className="generated-app-title">
          <div className="app-symbol">
            <Mail size={24} />
          </div>
          <div>
            <h1>{spec.title}</h1>
            <p>{spec.description}</p>
          </div>
        </header>
        <div className="app-mode-notice">
          <span className="app-mode-dot" />
          <strong>{mode === 'demo' ? 'Synthetic demo' : 'Live execution'}</strong>
          <span>
            {mode === 'demo'
              ? 'Model and service responses use fixed fixtures. No email is sent and no external calendar or tasks are changed.'
              : 'Runs enabled services and may create external records. Model and connection credentials are required.'}
          </span>
        </div>
        <p className="sr-only" role="status" aria-live="polite">
          {running
            ? `Processing: ${complete} of ${workflow.steps.length} steps completed.`
            : output
              ? `Workflow completed. Results are ready. ${workflow.steps.length} steps completed.`
              : failed
                ? `Workflow failed: ${failed.message}`
                : 'Ready to run.'}
        </p>
        <div className="generated-app-columns">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void run();
            }}
          >
            <details className="app-input-details" open={!running}>
              <summary>Run inputs</summary>
              <h2>{output ? 'Run again with new inputs' : 'Start with the details'}</h2>
              {spec.fields.map((field) => {
                const schema = workflow.inputSchema.properties?.[field.key] ?? {},
                  required = workflow.inputSchema.required?.includes(field.key);
                const props = {
                  id: `app-${field.key}`,
                  disabled: running,
                  required,
                  'aria-describedby': field.help ? `help-${field.key}` : undefined,
                };
                return (
                  <label
                    className={`app-field ${field.widget === 'checkbox' ? 'app-check-field' : ''}`}
                    key={field.key}
                    htmlFor={props.id}
                  >
                    <span>
                      {field.label}
                      {required && <small>Required</small>}
                    </span>
                    {field.widget === 'textarea' ? (
                      <textarea
                        {...props}
                        rows={5}
                        value={String(input[field.key] ?? '')}
                        onChange={(e) => setInput({ ...input, [field.key]: e.target.value })}
                      />
                    ) : field.widget === 'checkbox' ? (
                      <input
                        {...props}
                        required={false}
                        type="checkbox"
                        checked={input[field.key] === true}
                        onChange={(e) => setInput({ ...input, [field.key]: e.target.checked })}
                      />
                    ) : field.widget === 'select' ? (
                      <select
                        {...props}
                        value={String(input[field.key] ?? '')}
                        onChange={(e) => setInput({ ...input, [field.key]: e.target.value })}
                      >
                        {schema.enum.map((v: string) => (
                          <option key={v}>{v}</option>
                        ))}
                      </select>
                    ) : field.widget === 'json' ? (
                      <JsonInput
                        {...props}
                        value={input[field.key]}
                        onChange={(v) => setInput({ ...input, [field.key]: v })}
                        onError={(value) => setDraftErrors((v) => ({ ...v, [field.key]: value }))}
                      />
                    ) : (
                      <input
                        {...props}
                        type={field.widget === 'number' ? 'number' : 'text'}
                        min={schema.minimum}
                        max={schema.maximum}
                        step={schema.type === 'integer' ? 1 : 'any'}
                        value={String(input[field.key] ?? '')}
                        onChange={(e) =>
                          setInput({
                            ...input,
                            [field.key]:
                              field.widget === 'number'
                                ? e.target.value === ''
                                  ? undefined
                                  : Number(e.target.value)
                                : e.target.value,
                          })
                        }
                      />
                    )}{' '}
                    {field.help && <p id={`help-${field.key}`}>{field.help}</p>}
                  </label>
                );
              })}
            </details>
            <label className="guided-control">
              <input
                type="checkbox"
                checked={guided}
                disabled={running}
                onChange={(e) => setGuided(e.target.checked)}
              />
              Pause before each step
            </label>
            <div className="app-submit-row">
              <label>
                Run mode
                <select
                  aria-label="Application run mode"
                  disabled={running}
                  value={mode}
                  onChange={(e) => {
                    setMode(e.target.value as RunMode);
                    setEvents([]);
                    setError('');
                  }}
                >
                  <option value="demo">Demo</option>
                  <option value="live">Live</option>
                </select>
              </label>
              {running ? (
                <button type="button" onClick={() => controller.current?.abort()}>
                  <Square size={14} />
                  Stop
                </button>
              ) : (
                <button className="primary" type="submit">
                  <Play size={15} />
                  {spec.submitLabel}
                </button>
              )}
            </div>
            {(error || failed) && (
              <p className="app-error" role="alert">
                {error || failed?.message}
              </p>
            )}
          </form>
          {(livePreview || events.length > 0) && (
            <section className="runtime-experience" aria-label="Live operations">
              <div className="runtime-heading">
                <h2>Watch it work</h2>
                <span>
                  {complete}/{workflow.steps.length} complete
                </span>
              </div>
              {waiting && (
                <div className="runtime-next">
                  <p>Ready to {waiting.name.toLowerCase()}</p>
                  <button className="primary" disabled={advancing} onClick={() => void advance()}>
                    Run next step <ArrowRight size={14} />
                  </button>
                </div>
              )}
              <ol className="runtime-steps">
                {workflow.steps.map((step, index) => {
                  const status = stepStatus(step.id, events),
                    result = events.find((e) => e.stepId === step.id && e.type === 'step.output');
                  const failure = events.find(
                    (e) => e.stepId === step.id && e.type === 'step.failed',
                  );
                  return (
                    <li
                      id={`runtime-${step.id}`}
                      key={step.id}
                      data-state={status}
                      className={highlightedStep === step.id ? 'selected' : ''}
                    >
                      <div className="runtime-step-title">
                        <span className="runtime-number">
                          {status === 'Done' ? <Check size={14} /> : index + 1}
                        </span>
                        <strong>{step.name}</strong>
                        <span>{status}</span>
                      </div>
                      <p>{step.intent}</p>
                      {failure && <p className="app-error">{failure.message}</p>}
                      {result && (
                        <div className="runtime-result">
                          {Object.entries(result.data ?? {}).map(([key, value]) => (
                            <div key={key}>
                              <strong>{key.replaceAll('_', ' ')}</strong>
                              {typeof value === 'object' && value !== null ? (
                                <details>
                                  <summary>
                                    {Array.isArray(value)
                                      ? `${value.length} items`
                                      : 'View details'}
                                  </summary>
                                  <pre>{JSON.stringify(value, null, 2)}</pre>
                                </details>
                              ) : (
                                <p>{String(value)}</p>
                              )}
                            </div>
                          ))}
                        </div>
                      )}
                      {onInspectStep && (
                        <button className="inspect-step" onClick={() => onInspectStep(step.id)}>
                          View source
                        </button>
                      )}
                    </li>
                  );
                })}
              </ol>
            </section>
          )}
          <section
            ref={resultsRef}
            tabIndex={-1}
            className="app-results"
            aria-label="Application results"
          >
            <div className="app-results-title">
              <h2>
                {output
                  ? 'Your results'
                  : Object.keys(visibleOutput).length
                    ? 'Results so far'
                    : 'What this app will prepare'}
              </h2>
              {output && (
                <span>
                  <CheckCircle2 size={15} />
                  Ready
                </span>
              )}
            </div>
            {!Object.keys(visibleOutput).length ? (
              <>
                <div className="app-result-outline">
                  {spec.outputs.map((v) => (
                    <div key={v.key}>
                      {v.widget === 'meeting' ? (
                        <CalendarDays size={21} />
                      ) : v.widget === 'tasks' ? (
                        <ListTodo size={21} />
                      ) : (
                        <CheckCircle2 size={21} />
                      )}
                      <div>
                        <strong>{v.label}</strong>
                        <p>
                          {v.widget === 'meeting'
                            ? 'A meeting card and downloadable calendar event'
                            : v.widget === 'tasks'
                              ? 'An actionable checklist with owners and due dates'
                              : v.widget === 'table'
                                ? 'Structured records from your workflow'
                                : 'An output bound to your workflow'}
                        </p>
                      </div>
                    </div>
                  ))}
                </div>
                {running && (
                  <p role="status">
                    Processing… {complete} of {workflow.steps.length} steps completed.
                  </p>
                )}
              </>
            ) : (
              <>
                {!output && (
                  <p>Partial results · {running ? 'still working' : 'run did not finish'}</p>
                )}
                {spec.outputs
                  .filter((v) => Object.hasOwn(visibleOutput, v.key))
                  .map((v) => (
                    <section className="app-output-section" key={v.key}>
                      <h3>{v.label}</h3>
                      <AppOutput
                        widget={v.widget}
                        value={visibleOutput[v.key]}
                        storageKey={`${workflow.id}:${v.key}`}
                        onError={setError}
                      />
                    </section>
                  ))}
                {spec.followUp && output && (
                  <button className="primary followup-button" onClick={next}>
                    {spec.followUp.label}
                    <ArrowRight size={15} />
                  </button>
                )}
                <button
                  className="app-download"
                  onClick={() =>
                    download(`${workflow.id}.output.json`, JSON.stringify(visibleOutput, null, 2))
                  }
                >
                  <Download size={14} />
                  Download output data
                </button>
              </>
            )}
          </section>
        </div>
        {events.length > 0 && (
          <details className="app-trace">
            <summary>
              {output ? 'Completed' : 'Execution'} · {complete}/{workflow.steps.length} steps ·
              Inspect activity
            </summary>
            <ol>
              {events.map((e) => (
                <li key={e.sequence}>
                  <time>{(e.elapsedMs / 1000).toFixed(2)}s</time>
                  <span>{e.message}</span>
                </li>
              ))}
            </ol>
          </details>
        )}
        {historyId && (
          <a className="app-history-link" href={`/?run=${encodeURIComponent(historyId)}`}>
            Inspect this run in Studio <ArrowRight size={14} />
          </a>
        )}
        <footer className="generated-app-footer">
          Powered by an inspectable workflow · {workflow.steps.length} blocks · version{' '}
          {workflow.version}
        </footer>
      </div>
    </div>
  );
}
function JsonInput({
  value,
  onChange,
  onError,
  ...props
}: {
  value: unknown;
  onChange: (v: unknown) => void;
  onError: (s: string) => void;
  id: string;
  disabled: boolean;
  required?: boolean;
  'aria-describedby'?: string;
}) {
  const [text, setText] = useState(JSON.stringify(value ?? {}, null, 2)),
    [error, setError] = useState('');
  return (
    <>
      <textarea
        {...props}
        rows={5}
        value={text}
        onChange={(e) => {
          setText(e.target.value);
          try {
            onChange(JSON.parse(e.target.value));
            setError('');
            onError('');
          } catch {
            setError('Enter valid JSON');
            onError('Enter valid JSON');
          }
        }}
      />
      {error && (
        <span className="app-error" role="alert">
          {error}
        </span>
      )}
    </>
  );
}
function AppOutput({
  widget,
  value,
  storageKey,
  onError,
}: {
  widget: string;
  value: any;
  storageKey: string;
  onError: (s: string) => void;
}) {
  if (
    widget === 'meeting' &&
    value &&
    typeof value === 'object' &&
    typeof value.start === 'string' &&
    Number.isFinite(Date.parse(value.start))
  )
    return (
      <div className="meeting-output">
        <div className="meeting-date">
          <strong>
            {new Date(value.start).toLocaleDateString('en-US', {
              day: 'numeric',
              timeZone: 'UTC',
            })}
          </strong>
          <span>
            {new Date(value.start).toLocaleDateString('en-US', {
              month: 'short',
              timeZone: 'UTC',
            })}
          </span>
        </div>
        <div>
          <h4>{String(value.title ?? 'Meeting')}</h4>
          <p>
            {new Date(value.start).toLocaleString('en-US', {
              dateStyle: 'medium',
              timeStyle: 'short',
              timeZone: 'UTC',
            })}{' '}
            UTC
          </p>
          {value.end && (
            <p>
              Ends{' '}
              {new Date(value.end).toLocaleTimeString('en-US', {
                hour: '2-digit',
                minute: '2-digit',
                timeZone: 'UTC',
              })}{' '}
              UTC
            </p>
          )}
          <p>{String(value.agenda ?? '')}</p>
          <button
            onClick={() => {
              try {
                download('meeting.ics', calendarFile(value), 'text/calendar');
              } catch (e) {
                onError((e as Error).message);
              }
            }}
          >
            <CalendarDays size={14} />
            Download calendar event
          </button>
          <small>Downloading does not send invitations or sync a calendar.</small>
        </div>
      </div>
    );
  if (
    widget === 'tasks' &&
    Array.isArray(value) &&
    value.every((v) => v && typeof v === 'object' && !Array.isArray(v))
  )
    return <TaskList tasks={value} storageKey={storageKey} />;
  if (
    widget === 'table' &&
    Array.isArray(value) &&
    value.every((v) => v && typeof v === 'object')
  ) {
    const keys = [...new Set(value.flatMap((v) => Object.keys(v)))];
    return (
      <div className="app-data-table">
        <table>
          <thead>
            <tr>
              {keys.map((k) => (
                <th key={k}>{k}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {value.map((r, i) => (
              <tr key={i}>
                {keys.map((k) => (
                  <td key={k}>
                    {typeof r[k] === 'object' ? JSON.stringify(r[k]) : String(r[k] ?? '')}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
        {!value.length && <p>No records returned.</p>}
      </div>
    );
  }
  if ((widget === 'text' || widget === 'metric') && value !== null && typeof value !== 'object')
    return (
      <p className={widget === 'metric' ? 'app-metric' : 'app-text-output'}>
        {String(value ?? 'No output')}
      </p>
    );
  return <pre>{JSON.stringify(value ?? null, null, 2)}</pre>;
}
function TaskList({ tasks, storageKey }: { tasks: any[]; storageKey: string }) {
  const key = `studio.checklist.${storageKey}`,
    identity = JSON.stringify(tasks);
  const [checked, setChecked] = useState<Record<string, boolean>>(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(key) || '{}');
      return saved.identity === identity ? (saved.checked ?? {}) : {};
    } catch {
      return {};
    }
  });
  useEffect(() => {
    setChecked({});
    try {
      const saved = JSON.parse(localStorage.getItem(key) || '{}');
      if (saved.identity === identity) setChecked(saved.checked ?? {});
    } catch {}
  }, [identity, key]);
  return (
    <div className="app-task-list">
      {tasks.map((task, i) => {
        const id = String(task.id ?? i);
        return (
          <label key={id} className={checked[id] ? 'task-done' : ''}>
            <input
              type="checkbox"
              checked={!!checked[id]}
              onChange={(e) => {
                const next = { ...checked, [id]: e.target.checked };
                setChecked(next);
                try {
                  localStorage.setItem(key, JSON.stringify({ identity, checked: next }));
                } catch {}
              }}
            />
            <span>
              <strong>{String(task.title ?? task.task ?? JSON.stringify(task))}</strong>
              <small>
                {task.owner ? `Owner: ${task.owner}` : ''}
                {task.due ? ` · Due: ${task.due}` : ''}
              </small>
            </span>
            {checked[id] && <Check size={16} />}
          </label>
        );
      })}
      <p>Checklist progress is saved in this browser. External task completion is not synced.</p>
    </div>
  );
}
export default function StandaloneApp() {
  const id = decodeURIComponent(location.pathname.slice('/app/'.length));
  let workflow: Workflow | undefined;
  try {
    const list = JSON.parse(localStorage.getItem('studio.workflows.v2') || '[]');
    workflow = list.find((w: Workflow) => w.id === id);
    if (workflow && workflowIssues(workflow).length) workflow = undefined;
  } catch {}
  return workflow ? (
    <WorkflowApp workflow={workflow} />
  ) : (
    <div className="workflow-app generated-app-body">
      <h1>App not found in this browser</h1>
      <p>
        Open the workspace and import or create the workflow first. App URLs currently use local
        browser storage.
      </p>
      <a href="/">Open Semantic Studio</a>
    </div>
  );
}
