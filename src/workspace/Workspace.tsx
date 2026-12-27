import { LiveStudio } from './LiveStudio';
import { useEffect, useRef, useState } from 'react';
import {
  Bot,
  Braces,
  Network,
  Plug,
  History,
  ArrowUp,
  Play,
  Square,
  Plus,
  Download,
  ChevronRight,
  Check,
  LoaderCircle,
  Trash2,
  RotateCcw,
  Maximize2,
} from 'lucide-react';
import type { Connection } from '@xyflow/react';
import type {
  Workflow,
  WorkflowStep,
  StudioConnection,
  RunMode,
  RunRecord,
  RunEvent,
  Bindings,
} from './types';
import { supportWorkflow, agentWorkflow, memoryWorkflow, objectSchema } from './samples';
import { workflowIssues, dependencies } from './schema';
import { stable } from '../core/stable';
import { WorkflowGraph } from './WorkflowGraph';
import { readRunHistory, runHistoryEvent, saveRunHistory } from './run-history';
import { Connections, JsonField, post } from './Connections';
import { compile } from '../compiler/compile';
import { generate } from '../compiler/generate';
import './workspace.css';
import { InterfaceStudio } from './InterfaceStudio';
const defaults = [supportWorkflow, agentWorkflow, memoryWorkflow];
function loadWorkflows(): Workflow[] {
  try {
    const list = JSON.parse(localStorage.getItem('studio.workflows.v2') || 'null');
    if (Array.isArray(list) && list.length && list.every((w) => !workflowIssues(w).length))
      return list;
  } catch {}
  return structuredClone(defaults);
}
function exportJson(name: string, data: unknown) {
  const url = URL.createObjectURL(
    new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }),
  );
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
export default function Workspace() {
  const [requestedRun] = useState(() => new URLSearchParams(location.search).get('run'));
  const [initialHistory] = useState(() => {
    return requestedRun
      ? (readRunHistory().find((record) => record.id === requestedRun) ?? null)
      : null;
  });
  const [workflows, setWorkflows] = useState(loadWorkflows),
    [currentId, setCurrentId] = useState(
      () => initialHistory?.workflow.id ?? loadWorkflows()[0].id,
    ),
    [selected, setSelected] = useState(initialHistory?.workflow.steps[0]?.id ?? 'triage'),
    [page, setPage] = useState('workspace'),
    [tab, setTab] = useState('Flow'),
    [inspector, setInspector] = useState('Purpose');
  const workflow = workflows.find((w) => w.id === currentId) ?? workflows[0];
  const [provider, setProvider] = useState<{
      configured: boolean;
      model: string | null;
    }>({
      configured: false,
      model: null,
    }),
    [connections, setConnections] = useState<(StudioConnection & { problem?: string | null })[]>(
      [],
    ),
    [online, setOnline] = useState(false);
  const [prompt, setPrompt] = useState(''),
    [scope, setScope] = useState('workflow'),
    [planning, setPlanning] = useState(false),
    [proposal, setProposal] = useState<{
      workflow: Workflow;
      summary: string;
      base: string;
      relatedWorkflows?: Workflow[];
    } | null>(null),
    [error, setError] = useState(''),
    [notice, setNotice] = useState(
      requestedRun && !initialHistory
        ? 'Saved run not found in this browser. Run history keeps the ten most recent runs.'
        : '',
    );
  const [importText, setImportText] = useState('');
  const [mode, setMode] = useState<RunMode>('demo'),
    [running, setRunning] = useState(false),
    [inputText, setInputText] = useState(JSON.stringify(workflow.sampleInput, null, 2)),
    [run, setRun] = useState<RunRecord | null>(null),
    [past, setPast] = useState<RunRecord[]>(readRunHistory),
    [historyView, setHistoryView] = useState<RunRecord | null>(initialHistory),
    [showcase, setShowcase] = useState(false);
  const [snapshots, setSnapshots] = useState<Workflow[]>([]),
    [newKind, setNewKind] = useState<WorkflowStep['kind']>('model');
  const controller = useRef<AbortController | null>(null),
    planController = useRef<AbortController | null>(null);
  const view = historyView?.workflow ?? workflow,
    displayRun = historyView ?? run,
    events = displayRun?.events ?? [],
    step = view.steps.find((s) => s.id === selected),
    locked = running || planning || !!historyView;
  async function refresh() {
    try {
      const r = await fetch('/api/studio/status');
      if (!r.ok) throw new Error('Local server unavailable');
      const data = await r.json();
      setProvider(data.provider);
      setConnections(data.connections);
      setOnline(true);
    } catch {
      setOnline(false);
    }
  }
  useEffect(() => {
    void refresh();
    return () => {
      controller.current?.abort();
      planController.current?.abort();
    };
  }, []);
  useEffect(() => {
    try {
      localStorage.setItem('studio.workflows.v2', JSON.stringify(workflows));
    } catch {
      setNotice('Local storage is full. Export your workflow to preserve changes.');
    }
  }, [workflows]);
  useEffect(() => {
    setInputText(JSON.stringify(workflow.sampleInput, null, 2));
  }, [workflow.id, workflow.sampleInput]);
  useEffect(() => {
    const refreshHistory = () => setPast(readRunHistory());
    window.addEventListener(runHistoryEvent, refreshHistory);
    window.addEventListener('storage', refreshHistory);
    return () => {
      window.removeEventListener(runHistoryEvent, refreshHistory);
      window.removeEventListener('storage', refreshHistory);
    };
  }, []);
  function commit(next: Workflow) {
    if (locked) return false;
    const issues = workflowIssues(next);
    if (issues.length) {
      setError(issues.slice(0, 6).join('\n'));
      return false;
    }
    setSnapshots((s) => [...s, workflow].slice(-20));
    const saved = { ...next, id: workflow.id, version: workflow.version + 1 };
    setWorkflows((ws) => ws.map((w) => (w.id === workflow.id ? saved : w)));
    setRun(null);
    setError('');
    setNotice(`Saved version ${saved.version}.`);
    return true;
  }
  function switchWorkflow(id: string) {
    setCurrentId(id);
    setSelected(workflows.find((w) => w.id === id)?.steps[0]?.id ?? 'input');
    setRun(null);
    setHistoryView(null);
    setProposal(null);
    setSnapshots([]);
    setError('');
    setNotice('');
    setScope('workflow');
  }
  function editStep(next: WorkflowStep) {
    commit({
      ...workflow,
      steps: workflow.steps.map((s) => (s.id === next.id ? next : s)),
    });
  }
  function connect(c: Connection) {
    if (
      !c.source ||
      !c.target ||
      !c.targetHandle ||
      !c.sourceHandle ||
      c.target === 'input' ||
      c.source === 'output'
    )
      return;
    const next = structuredClone(workflow),
      from = c.sourceHandle === '$all' ? c.source : `${c.source}.${c.sourceHandle}`;
    if (c.target === 'output') next.outputs[c.targetHandle] = { from };
    else {
      const s = next.steps.find((s) => s.id === c.target);
      if (!s) return;
      if (c.targetHandle === '_after') {
        if (c.source !== 'input') s.dependsOn = [...new Set([...s.dependsOn, c.source])];
      } else s.inputs[c.targetHandle] = { from };
    }
    commit(next);
  }
  async function propose() {
    if (!prompt.trim() || locked) return;
    setPlanning(true);
    setError('');
    setProposal(null);
    planController.current = new AbortController();
    const base = stable(workflow);
    try {
      const result = await post(
        'plan',
        {
          prompt,
          current: workflow,
          ...(scope === 'block' && step ? { scope: step.id } : {}),
        },
        planController.current.signal,
      );
      setProposal({ ...result, base });
    } catch (e) {
      setError((e as Error).name === 'AbortError' ? 'Prompt cancelled.' : (e as Error).message);
    } finally {
      setPlanning(false);
    }
  }
  async function startRun() {
    if (running || planning) return;
    setError('');
    setNotice('');
    setHistoryView(null);
    setRun(null);
    let input: unknown;
    try {
      input = JSON.parse(inputText);
    } catch {
      setError('Input is not valid JSON. Open the input boundary and correct it.');
      setSelected('input');
      return;
    }
    setRunning(true);
    controller.current = new AbortController();
    const record: RunRecord = {
      id: crypto.randomUUID(),
      workflow: structuredClone(workflow),
      mode,
      source: 'studio',
      events: [],
      startedAt: new Date().toISOString(),
    };
    const consume = (line: string) => {
      if (!line.trim()) return;
      const event = JSON.parse(line) as RunEvent;
      record.id = event.runId;
      record.events.push(event);
      setRun({ ...record, events: [...record.events] });
    };
    try {
      const response = await fetch('/api/studio/run', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Studio-Client': 'workspace',
        },
        body: JSON.stringify({ workflow, input, mode }),
        signal: controller.current.signal,
      });
      if (!response.ok) {
        const r = await response.json();
        throw new Error(r.error || 'Run failed to start');
      }
      const reader = response.body!.getReader(),
        decoder = new TextDecoder();
      let buffer = '';
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        let nl;
        while ((nl = buffer.indexOf('\n')) >= 0) {
          consume(buffer.slice(0, nl));
          buffer = buffer.slice(nl + 1);
        }
      }
      if (buffer.trim()) consume(buffer);
      if (
        !record.events.some((e) =>
          ['run.completed', 'run.failed', 'run.cancelled'].includes(e.type),
        )
      )
        throw new Error('Run stream disconnected before completion');
    } catch (e) {
      const stopped = controller.current.signal.aborted;
      record.events.push({
        runId: record.id,
        sequence: record.events.length + 1,
        at: new Date().toISOString(),
        elapsedMs: Date.now() - Date.parse(record.startedAt),
        type: stopped ? 'run.cancelled' : 'run.failed',
        message: stopped
          ? 'Run stopped. External actions may already have completed.'
          : (e as Error).message,
        mode,
      });
      setRun({ ...record, events: [...record.events] });
    } finally {
      setRunning(false);
      try {
        setPast(saveRunHistory(record));
      } catch {
        setNotice('Run history could not be saved. Export the current run.');
      }
    }
  }
  function addBlock() {
    const id = `step_${Date.now()}`,
      config: WorkflowStep['config'] =
        newKind === 'model'
          ? {
              instruction: 'Describe what this agent should do.',
              tools: [],
              maxTurns: 3,
              sampleOutput: { result: 'Illustrative output' },
            }
          : newKind === 'effect'
            ? { connectionId: 'cloud_output' }
            : newKind === 'constraint'
              ? { predicate: 'true' }
              : { expressions: { result: '"New output"' } };
    const s: WorkflowStep = {
      id,
      name: newKind === 'model' ? 'New agent' : `New ${newKind}`,
      kind: newKind,
      intent: 'Define this block by prompting or editing its settings.',
      dependsOn: [],
      inputs: {},
      outputSchema:
        newKind === 'effect'
          ? { type: 'object' }
          : objectSchema(
              newKind === 'constraint'
                ? { passed: { type: 'boolean' } }
                : { result: { type: 'string' } },
            ),
      config,
    };
    if (commit({ ...workflow, steps: [...workflow.steps, s] })) {
      setSelected(id);
      setScope('block');
    }
  }
  const terminal = [...events]
      .reverse()
      .find((e) => ['run.completed', 'run.failed', 'run.cancelled'].includes(e.type)),
    output = [...events].reverse().find((e) => e.type === 'run.completed')?.data;
  return (
    <div className={`studio-workspace ${showcase ? 'showcase' : ''}`}>
      <header className="studio-header">
        <a href="/" className="studio-brand">
          <Braces size={23} />
          <strong>Semantic Studio</strong>
        </a>
        <nav aria-label="Studio navigation">
          <a className="engineering-link" href="http://127.0.0.1:4182/repo">Intent graph</a>
          <button
            className={page === 'workspace' ? 'active' : ''}
            onClick={() => setPage('workspace')}
          >
            <Network size={15} />
            Workspace
          </button>
          <button className={page === 'live' ? 'active' : ''} onClick={() => setPage('live')}>
            <Braces size={15} />
            Live studio
          </button>
          <button
            className={page === 'connections' ? 'active' : ''}
            onClick={() => {
              setPage('connections');
              void refresh();
            }}
          >
            <Plug size={15} />
            Connections
          </button>
          <button className={page === 'runs' ? 'active' : ''} onClick={() => setPage('runs')}>
            <History size={15} />
            Runs
          </button>
        </nav>
        <a className="engineering-link" href="/editor">
          Compiler lab
          <ChevronRight size={13} />
        </a>
      </header>
      {!online && (
        <div className="workspace-error" role="status">
          Local execution server is unavailable. Run <code>npm run dev</code> to enable prompting,
          connections, and live runs. <button onClick={() => void refresh()}>Retry</button>
        </div>
      )}
      {page === 'live' ? (
        <LiveStudio
          key={workflow.id}
          workflow={workflow}
          onSave={commit}
          locked={locked}
          onOpenWorkflow={switchWorkflow}
          onEdit={() => setPage('workspace')}
        />
      ) : page === 'connections' ? (
        <Connections connections={connections} provider={provider} onRefresh={refresh} />
      ) : page === 'runs' ? (
        <section className="runs-page">
          <h1>Run history</h1>
          <p>
            Inspect the exact workflow version, data, and events from each run. Saved in this
            browser.
          </p>
          {!past.length ? (
            <div className="workspace-empty">
              <History size={30} />
              <h2>No runs yet</h2>
              <p>Run a workflow to start collecting traces and outputs.</p>
              <button onClick={() => setPage('workspace')}>Open workspace</button>
            </div>
          ) : (
            <table>
              <thead>
                <tr>
                  <th>Workflow</th>
                  <th>Started from</th>
                  <th>Mode</th>
                  <th>Result</th>
                  <th>Started</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {past.map((r, i) => (
                  <tr key={`${r.id}_${i}`}>
                    <td>
                      {r.workflow.name}
                      <small>Version {r.workflow.version}</small>
                    </td>
                    <td>{r.source === 'app' ? 'App interface' : 'Studio'}</td>
                    <td>{r.mode}</td>
                    <td>{r.events.at(-1)?.type.replace('run.', '') ?? 'unknown'}</td>
                    <td>{new Date(r.startedAt).toLocaleString()}</td>
                    <td>
                      <button
                        onClick={() => {
                          setHistoryView(r);
                          if (workflows.some((item) => item.id === r.workflow.id))
                            setCurrentId(r.workflow.id);
                          setSelected(r.workflow.steps[0]?.id ?? 'input');
                          setPage('workspace');
                        }}
                      >
                        Inspect run
                        <ChevronRight size={14} />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>
      ) : (
        <>
          <div className="workspace-titlebar">
            <div>
              <select
                aria-label="Choose workflow"
                disabled={locked}
                value={currentId}
                onChange={(e) => switchWorkflow(e.target.value)}
              >
                {workflows.map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.name}
                  </option>
                ))}
              </select>
              <span className="version-chip">v{view.version}</span>
              <p>{view.intent}</p>
            </div>
            <div className="workspace-actions">
              <button
                title="Presentation view"
                aria-label="Toggle presentation view"
                onClick={() => setShowcase((v) => !v)}
              >
                <Maximize2 size={15} />
              </button>
              <button
                disabled={locked}
                onClick={() => {
                  const id = `workflow_${Date.now()}`,
                    fresh: Workflow = {
                      schemaVersion: 'studio-workflow/1',
                      id,
                      version: 1,
                      name: 'Untitled workflow',
                      intent: 'Describe what you want to build.',
                      maxConcurrency: 1,
                      inputSchema: objectSchema({
                        request: { type: 'string' },
                      }),
                      sampleInput: {
                        request: 'Describe the task for this agent.',
                      },
                      steps: [
                        {
                          id: 'agent',
                          name: 'New agent',
                          kind: 'model',
                          intent: 'Define this agent through a prompt.',
                          dependsOn: [],
                          inputs: { request: { from: 'input.request' } },
                          outputSchema: objectSchema({
                            result: { type: 'string' },
                          }),
                          config: {
                            instruction: 'Respond to the request with a result string.',
                            sampleOutput: {
                              result: 'Illustrative output. Configure a model for live execution.',
                            },
                            tools: [],
                            maxTurns: 3,
                          },
                        },
                      ],
                      outputs: { result: { from: 'agent.result' } },
                    };
                  setWorkflows((w) => [...w, fresh]);
                  setCurrentId(id);
                  setSelected('agent');
                  setRun(null);
                  setProposal(null);
                  setSnapshots([]);
                }}
              >
                <Plus size={14} />
                New
              </button>
              <select
                aria-label="Run mode"
                disabled={running}
                value={mode}
                onChange={(e) => setMode(e.target.value as RunMode)}
              >
                <option value="demo">Demo</option>
                <option value="live">Live</option>
              </select>
              {running ? (
                <button onClick={() => controller.current?.abort()}>
                  <Square size={14} />
                  Stop run
                </button>
              ) : (
                <button
                  className="primary"
                  disabled={!online || planning || !!historyView}
                  onClick={() => void startRun()}
                >
                  <Play size={14} />
                  Run {mode === 'demo' ? 'demo' : 'live'}
                </button>
              )}
            </div>
          </div>
          {historyView && (
            <div className="workspace-notice">
              Inspecting saved run · {new Date(historyView.startedAt).toLocaleString()} · read-only{' '}
              <button onClick={() => setHistoryView(null)}>Return to current workflow</button>
            </div>
          )}
          {error && (
            <div className="workspace-error" role="alert">
              {error}
              <button onClick={() => setError('')}>Dismiss</button>
            </div>
          )}
          {notice && (
            <div className="workspace-notice" role="status">
              {notice}
            </div>
          )}
          <div className="workspace-layout">
            <aside className="prompt-panel">
              <div className="prompt-heading">
                <Bot size={19} />
                <h2>Build with intent</h2>
              </div>
              <p>
                Describe the outcome. Agents, rules, and connections become an inspectable workflow.
              </p>
              <label className="prompt-scope">
                Prompt scope
                <select value={scope} disabled={locked} onChange={(e) => setScope(e.target.value)}>
                  <option value="workflow">Whole workflow</option>
                  <option value="block" disabled={!step}>
                    Selected block{step ? ` · ${step.name}` : ''}
                  </option>
                </select>
              </label>
              <label className="sr-only" htmlFor="workflow-prompt">
                Describe a workflow or change
              </label>
              <textarea
                id="workflow-prompt"
                className="prompt-input"
                value={prompt}
                onChange={(e) => setPrompt(e.target.value)}
                placeholder={
                  'Describe the outcome, input data, agents, rules, tools, and where the result should go…'
                }
                disabled={locked}
                rows={8}
              />
              <div className="prompt-submit">
                <span>{provider.configured ? provider.model : 'Model setup required'}</span>
                {planning ? (
                  <button
                    aria-label="Cancel prompt"
                    onClick={() => planController.current?.abort()}
                  >
                    <Square size={15} />
                  </button>
                ) : (
                  <button
                    className="primary"
                    disabled={!prompt.trim() || locked || !online}
                    onClick={() => void propose()}
                  >
                    <ArrowUp size={16} />
                    Propose
                  </button>
                )}
              </div>
              {!provider.configured && (
                <p className="muted">
                  Connect a model for free-form prompting. The examples below run with clearly
                  labeled fixtures.{' '}
                  <button className="text-button" onClick={() => setPage('connections')}>
                    Set up model
                    <ChevronRight size={12} />
                  </button>
                </p>
              )}
              <details className="proposal-import">
                <summary>Import agent proposal</summary>
                <p>
                  Paste a workflow authored by your coding agent. This validates the structure
                  locally; it does not call a model.
                </p>
                <textarea
                  aria-label="Agent proposal JSON"
                  value={importText}
                  disabled={locked}
                  onChange={(e) => setImportText(e.target.value)}
                  placeholder='{"summary":"…","workflow":{…}}'
                />
                <button
                  disabled={locked || !importText.trim()}
                  onClick={() => {
                    try {
                      const parsed = JSON.parse(importText);
                      if (typeof parsed.summary !== 'string')
                        throw new Error('Proposal needs a summary');
                      const related = parsed.relatedWorkflows ?? [];
                      if (!Array.isArray(related))
                        throw new Error('Related workflows must be an array');
                      for (const w of [parsed.workflow, ...related]) {
                        const issues = workflowIssues(w);
                        if (issues.length) throw new Error(issues.join('; '));
                      }
                      if (new Set(related.map((w: Workflow) => w.id)).size !== related.length)
                        throw new Error('Duplicate related workflow IDs');
                      for (const w of related) {
                        if (w.id === workflow.id || w.id === parsed.workflow.id)
                          throw new Error('Related workflow must have a separate ID');
                        const existing = workflows.find((x) => x.id === w.id);
                        if (existing && stable(existing) !== stable(w))
                          throw new Error(`Workflow ${w.id} already exists with different content`);
                      }
                      setProposal({
                        workflow: parsed.workflow,
                        summary: `Imported agent proposal · ${parsed.summary}`,
                        relatedWorkflows: related,
                        base: stable(workflow),
                      });
                      setScope('workflow');
                      setError('');
                    } catch (e) {
                      setError((e as Error).message);
                    }
                  }}
                >
                  Validate imported proposal
                </button>
              </details>
              {planning && (
                <p role="status">
                  <LoaderCircle size={14} className="spin" />
                  Building a validated proposal…
                </p>
              )}
              {proposal && (
                <div className="proposal">
                  <h3>Proposed change</h3>
                  <p>{proposal.summary}</p>
                  <p className="muted">
                    {
                      proposal.workflow.steps.filter(
                        (s) => stable(s) !== stable(workflow.steps.find((x) => x.id === s.id)),
                      ).length
                    }{' '}
                    added or changed blocks ·{' '}
                    {
                      workflow.steps.filter(
                        (s) => !proposal.workflow.steps.some((x) => x.id === s.id),
                      ).length
                    }{' '}
                    removed
                  </p>
                  <div className="workspace-actions">
                    <button
                      className="primary"
                      disabled={locked}
                      onClick={() => {
                        if (stable(workflow) !== proposal.base) {
                          setError(
                            'The workflow changed after this proposal. Generate a fresh proposal.',
                          );
                          return;
                        }
                        if (commit(proposal.workflow)) {
                          if (proposal.relatedWorkflows?.length)
                            setWorkflows((ws) => [
                              ...ws,
                              ...proposal.relatedWorkflows!.filter(
                                (w) => !ws.some((x) => x.id === w.id),
                              ),
                            ]);
                          setImportText('');
                          setProposal(null);
                          setPrompt('');
                        }
                      }}
                    >
                      <Check size={14} />
                      Apply proposal
                    </button>
                    <button onClick={() => setProposal(null)}>Discard</button>
                  </div>
                  <details>
                    <summary>Inspect proposed structure</summary>
                    <pre>{JSON.stringify(proposal.workflow, null, 2)}</pre>
                  </details>
                </div>
              )}
              <div className="prompt-examples">
                <h3>Starting points</h3>
                <button onClick={() => window.location.assign('/creator/')}>
                  <span>GTA Creator Desk</span>
                  <ChevronRight size={14} />
                </button>
                {defaults.map((w) => (
                  <button
                    disabled={locked}
                    key={w.id}
                    onClick={() => {
                      if (workflows.some((x) => x.id === w.id)) switchWorkflow(w.id);
                      else {
                        setWorkflows((ws) => [...ws, structuredClone(w)]);
                        setCurrentId(w.id);
                      }
                      setTab('Flow');
                    }}
                  >
                    <span>{w.name}</span>
                    <ChevronRight size={14} />
                  </button>
                ))}
              </div>
              <div className="orchestration-setting">
                <h3>Orchestration</h3>
                <label>
                  Parallel steps
                  <select
                    disabled={locked}
                    value={view.maxConcurrency}
                    onChange={(e) =>
                      commit({
                        ...workflow,
                        maxConcurrency: Number(e.target.value),
                      })
                    }
                  >
                    {[1, 2, 3, 4].map((n) => (
                      <option key={n} value={n}>
                        {n === 1 ? 'Sequential' : `Up to ${n} independent steps`}
                      </option>
                    ))}
                  </select>
                </label>
                <p className="muted">
                  Data dependencies determine handoffs. Agent turns and tool access are bounded per
                  block.
                </p>
              </div>
            </aside>
            <main className="flow-panel">
              <div className="flow-toolbar">
                <div role="tablist" aria-label="Workspace view">
                  {['Flow', 'App interface', 'Live output', 'Structure'].map((t) => (
                    <button
                      role="tab"
                      aria-selected={tab === t}
                      key={t}
                      className={tab === t ? 'active' : ''}
                      onClick={() => setTab(t)}
                    >
                      {t}
                    </button>
                  ))}
                </div>
                <div className="workspace-actions">
                  <select
                    aria-label="New block kind"
                    value={newKind}
                    disabled={locked}
                    onChange={(e) => setNewKind(e.target.value as WorkflowStep['kind'])}
                  >
                    {['model', 'function', 'decision', 'effect', 'constraint'].map((k) => (
                      <option key={k} value={k}>
                        {k === 'model' ? 'Agent' : k === 'effect' ? 'Connection' : k}
                      </option>
                    ))}
                  </select>
                  <button aria-label="Add workflow block" disabled={locked} onClick={addBlock}>
                    <Plus size={14} />
                  </button>
                </div>
              </div>
              {tab === 'Flow' ? (
                <div className="flow-canvas">
                  <WorkflowGraph
                    key={view.id + (historyView?.id ?? '')}
                    workflow={view}
                    selected={selected}
                    onSelect={(id) => {
                      setSelected(id);
                      setInspector('Purpose');
                    }}
                    onConnect={connect}
                    onPosition={(id, position) => {
                      const s = workflow.steps.find((s) => s.id === id);
                      if (s) editStep({ ...s, position });
                    }}
                    events={events}
                    locked={locked}
                  />
                </div>
              ) : tab === 'App interface' ? (
                <InterfaceStudio key={view.id} workflow={view} locked={locked} onSave={commit} />
              ) : tab === 'Live output' ? (
                <div className="output-page">
                  <div className="output-heading">
                    <h2>Live output</h2>
                    <span className="mode-label">
                      {displayRun ? `${displayRun.mode} run` : 'No run selected'}
                    </span>
                  </div>
                  {output ? (
                    <OutputView data={output} />
                  ) : (
                    <div className="workspace-empty">
                      <Play size={26} />
                      <h3>
                        {running
                          ? 'Waiting for the workflow output'
                          : 'Run the workflow to see its output'}
                      </h3>
                      <p>
                        {terminal?.message ??
                          'Inspect each step’s data as it arrives in the activity stream.'}
                      </p>
                    </div>
                  )}
                </div>
              ) : (
                <div className="structure-page">
                  <div className="workspace-actions">
                    <button onClick={() => exportJson(`${view.id}.workflow.json`, view)}>
                      <Download size={14} />
                      Export workflow
                    </button>
                    <button
                      disabled={locked || !snapshots.length}
                      onClick={() => {
                        const old = snapshots.at(-1);
                        if (old) commit({ ...old, version: workflow.version });
                        setSnapshots((s) => s.slice(0, -2));
                      }}
                    >
                      <RotateCcw size={14} />
                      Undo change
                    </button>
                  </div>
                  <JsonField
                    label="Workflow structure"
                    value={view}
                    onSave={(v) => {
                      if (locked)
                        throw new Error(
                          'This workflow is read-only during a run or historical inspection',
                        );
                      commit(v);
                    }}
                  />
                </div>
              )}
              <section className="live-stream">
                <div className="live-stream-header">
                  <h3>
                    <span className={running ? 'live-dot active' : 'live-dot'} />
                    {running
                      ? 'Running'
                      : terminal?.type === 'run.completed'
                        ? 'Run complete'
                        : terminal?.type === 'run.failed'
                          ? 'Run failed'
                          : terminal?.type === 'run.cancelled'
                            ? 'Run stopped'
                            : 'Run activity'}
                  </h3>
                  <span>
                    {displayRun
                      ? `${displayRun.mode.toUpperCase()} · v${displayRun.workflow.version}`
                      : 'Awaiting execution'}
                  </span>
                  {displayRun && (
                    <button
                      aria-label="Export run trace"
                      onClick={() => exportJson(`${displayRun.id}.run.json`, displayRun)}
                    >
                      <Download size={13} />
                    </button>
                  )}
                </div>
                <div className="event-list" aria-live="polite">
                  {!events.length ? (
                    <p className="muted">
                      Run events, agent tool calls, and outputs appear here as execution happens.
                    </p>
                  ) : (
                    events.map((e) => (
                      <button
                        key={e.sequence}
                        className={e.type.includes('failed') ? 'event-failed' : ''}
                        onClick={() => {
                          if (e.stepId) {
                            setSelected(e.stepId);
                            setInspector('Run');
                          } else if (e.type === 'run.completed') setTab('Live output');
                        }}
                      >
                        <time>{(e.elapsedMs / 1000).toFixed(2)}s</time>
                        <span>
                          {e.stepId && (
                            <strong>{view.steps.find((s) => s.id === e.stepId)?.name} · </strong>
                          )}
                          {e.message}
                        </span>
                        {e.data && <ChevronRight size={12} />}
                      </button>
                    ))
                  )}
                </div>
              </section>
            </main>
            <aside className="workflow-inspector">
              <div className="inspector-heading">
                <span>{step?.kind === 'model' ? 'Agent' : (step?.kind ?? 'Boundary')}</span>
                <h2>
                  {step?.name ?? (selected === 'input' ? 'Workflow input' : 'Workflow output')}
                </h2>
                {step && <code>{step.id}</code>}
              </div>
              {step ? (
                <>
                  <div
                    className="inspector-tabs"
                    role="tablist"
                    aria-label="Workflow block inspector"
                  >
                    {['Purpose', 'Data', 'Logic', 'Run'].map((t) => (
                      <button
                        role="tab"
                        aria-selected={inspector === t}
                        key={t}
                        className={inspector === t ? 'active' : ''}
                        onClick={() => setInspector(t)}
                      >
                        {t}
                      </button>
                    ))}
                  </div>
                  <fieldset
                    disabled={locked && inspector !== 'Run'}
                    className="inspector-content"
                    key={`${step.id}_${view.version}`}
                  >
                    {inspector === 'Purpose' ? (
                      <>
                        <p>{step.intent}</p>
                        {step.kind === 'model' && (
                          <>
                            <label>
                              Agent instructions
                              <textarea
                                defaultValue={step.config.instruction}
                                rows={7}
                                disabled={locked}
                                onBlur={(e) => {
                                  if (e.target.value !== step.config.instruction)
                                    editStep({
                                      ...step,
                                      config: {
                                        ...step.config,
                                        instruction: e.target.value,
                                      },
                                    });
                                }}
                              />
                            </label>
                            <label>
                              Maximum model turns
                              <select
                                disabled={locked}
                                value={step.config.maxTurns ?? 3}
                                onChange={(e) =>
                                  editStep({
                                    ...step,
                                    config: {
                                      ...step.config,
                                      maxTurns: Number(e.target.value),
                                    },
                                  })
                                }
                              >
                                {[1, 2, 3, 4, 5, 6].map((n) => (
                                  <option key={n}>{n}</option>
                                ))}
                              </select>
                            </label>
                            <h3>Available tools</h3>
                            {connections.map((c) => (
                              <label className="checkbox-label tool-choice" key={c.id}>
                                <input
                                  disabled={locked}
                                  type="checkbox"
                                  checked={step.config.tools?.includes(c.id) ?? false}
                                  onChange={(e) =>
                                    editStep({
                                      ...step,
                                      config: {
                                        ...step.config,
                                        tools: e.target.checked
                                          ? [...(step.config.tools ?? []), c.id]
                                          : (step.config.tools ?? []).filter((id) => id !== c.id),
                                      },
                                    })
                                  }
                                />
                                <span>
                                  {c.name}
                                  <small>{c.problem ? 'Needs setup' : 'Configured'}</small>
                                </span>
                              </label>
                            ))}
                          </>
                        )}
                        {step.kind === 'effect' && (
                          <>
                            <label>
                              Connection
                              <select
                                disabled={locked}
                                value={step.config.connectionId}
                                onChange={(e) => {
                                  const c = connections.find((c) => c.id === e.target.value)!;
                                  editStep({
                                    ...step,
                                    outputSchema: c.outputSchema,
                                    config: { connectionId: c.id },
                                  });
                                }}
                              >
                                {connections.map((c) => (
                                  <option key={c.id} value={c.id}>
                                    {c.name}
                                  </option>
                                ))}
                              </select>
                            </label>
                            <p className="muted">
                              {connections.find((c) => c.id === step.config.connectionId)
                                ?.problem ??
                                'Connection configured. Live execution verifies the operation.'}
                            </p>
                            <button onClick={() => setPage('connections')}>
                              Manage connections
                              <ChevronRight size={13} />
                            </button>
                          </>
                        )}
                        <button
                          className="text-button"
                          disabled={locked}
                          onClick={() => {
                            setScope('block');
                            document.getElementById('workflow-prompt')?.focus();
                          }}
                        >
                          Change this block with a prompt
                          <ArrowUp size={13} />
                        </button>
                        <h3>Handoffs</h3>
                        <p className="muted">
                          {dependencies(step).length
                            ? dependencies(step)
                                .map((id) => view.steps.find((s) => s.id === id)?.name ?? id)
                                .join(' → ')
                            : 'Starts when its workflow input is available.'}
                        </p>
                      </>
                    ) : inspector === 'Data' ? (
                      <>
                        <p className="muted">
                          Connect ports on the graph, or bind input names to data paths. Use{' '}
                          <code>{'{"from":"step_id.field"}'}</code> or{' '}
                          <code>{'{"value":123}'}</code>.
                        </p>
                        <JsonField
                          label="Input bindings"
                          value={step.inputs}
                          onSave={(v) => editStep({ ...step, inputs: v })}
                        />
                        <JsonField
                          label="Output contract"
                          value={step.outputSchema}
                          onSave={(v) => editStep({ ...step, outputSchema: v })}
                        />
                        <JsonField
                          label="Wait for steps"
                          value={step.dependsOn}
                          onSave={(v) => editStep({ ...step, dependsOn: v })}
                        />
                      </>
                    ) : inspector === 'Logic' ? (
                      <>
                        <JsonField
                          label="Block configuration"
                          value={step.config}
                          onSave={(v) => editStep({ ...step, config: v })}
                        />
                        <label>
                          Run condition (optional)
                          <input
                            defaultValue={step.when ?? ''}
                            disabled={locked}
                            placeholder="amount > 0"
                            onBlur={(e) => {
                              if (e.target.value !== (step.when ?? '')) {
                                const next = { ...step };
                                if (e.target.value) next.when = e.target.value;
                                else delete next.when;
                                editStep(next);
                              }
                            }}
                          />
                        </label>
                        {step.config.program && (
                          <>
                            <details>
                              <summary>Compiled semantic IR</summary>
                              <pre>{JSON.stringify(compile(step.config.program), null, 2)}</pre>
                            </details>
                            <details>
                              <summary>Generated TypeScript</summary>
                              <pre>{generate(compile(step.config.program))}</pre>
                            </details>
                          </>
                        )}
                      </>
                    ) : (
                      <>
                        <p className="muted">
                          Actual events for this block, including bindings and tool results.
                        </p>
                        {events
                          .filter((e) => e.stepId === step.id)
                          .map((e) => (
                            <details
                              key={e.sequence}
                              open={e.type === 'step.output' || e.type === 'step.failed'}
                            >
                              <summary>
                                {e.type.replace('step.', '')} · {(e.elapsedMs / 1000).toFixed(2)}s
                              </summary>
                              <p>{e.message}</p>
                              {e.data && <pre>{JSON.stringify(e.data, null, 2)}</pre>}
                            </details>
                          ))}
                        {!events.some((e) => e.stepId === step.id) && (
                          <p>No run data for this block yet.</p>
                        )}
                      </>
                    )}
                    <button
                      className="delete-block"
                      disabled={locked}
                      onClick={() => {
                        const next = {
                          ...workflow,
                          steps: workflow.steps.filter((s) => s.id !== step.id),
                        };
                        if (commit(next)) setSelected('input');
                      }}
                    >
                      <Trash2 size={13} />
                      Remove block
                    </button>
                  </fieldset>
                </>
              ) : (
                <fieldset disabled={locked} className="inspector-content">
                  {selected === 'input' ? (
                    <>
                      <p className="muted">
                        Use this JSON input for the next run. External source blocks can add data
                        through a named connection.
                      </p>
                      <label>
                        Run input
                        <textarea
                          aria-label="Workflow run input"
                          rows={9}
                          value={
                            historyView
                              ? JSON.stringify(
                                  historyView.events.find((e) => e.type === 'run.started')?.data
                                    ?.input ?? {},
                                  null,
                                  2,
                                )
                              : inputText
                          }
                          disabled={running || !!historyView}
                          onChange={(e) => setInputText(e.target.value)}
                        />
                      </label>
                      <JsonField
                        label="Input contract"
                        value={view.inputSchema}
                        onSave={(v) => commit({ ...workflow, inputSchema: v })}
                      />
                      <button
                        disabled={locked}
                        onClick={() => {
                          try {
                            commit({
                              ...workflow,
                              sampleInput: JSON.parse(inputText),
                            });
                          } catch (e) {
                            setError((e as Error).message);
                          }
                        }}
                      >
                        Save as example input
                      </button>
                    </>
                  ) : (
                    <>
                      <p className="muted">
                        Expose the data this workflow produces. Add a connection block to deliver it
                        to another feature or service.
                      </p>
                      <JsonField
                        label="Output bindings"
                        value={view.outputs}
                        onSave={(v) => commit({ ...workflow, outputs: v })}
                      />
                      {output && <OutputView data={output} />}
                    </>
                  )}
                </fieldset>
              )}
            </aside>
          </div>
          <footer className="workspace-footer">
            <span>
              {view.steps.length} blocks · {view.steps.filter((s) => s.kind === 'model').length}{' '}
              agents · {view.maxConcurrency} parallel step limit
            </span>
            <span>
              {mode === 'demo'
                ? 'Demo uses fixed model and connection fixtures'
                : 'Live runs call enabled services and may perform configured actions'}
            </span>
          </footer>
        </>
      )}
    </div>
  );
}
function OutputView({ data }: { data: Record<string, unknown> }) {
  return (
    <div className="output-values">
      {Object.entries(data).map(([key, value]) => (
        <section key={key}>
          <h3>{key.replaceAll('_', ' ')}</h3>
          {Array.isArray(value) &&
          value.every((v) => v && typeof v === 'object' && !Array.isArray(v)) ? (
            <div className="output-table">
              {value.length ? (
                <table>
                  <thead>
                    <tr>
                      {[...new Set(value.flatMap((v) => Object.keys(v)))].map((k) => (
                        <th key={k}>{k}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {value.map((row, i) => (
                      <tr key={i}>
                        {[...new Set(value.flatMap((v) => Object.keys(v)))].map((k) => (
                          <td key={k}>
                            {typeof row[k] === 'object'
                              ? JSON.stringify(row[k])
                              : String(row[k] ?? '')}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              ) : (
                <p className="muted">No rows returned.</p>
              )}
            </div>
          ) : typeof value === 'object' ? (
            <pre>{JSON.stringify(value, null, 2)}</pre>
          ) : (
            <p className={typeof value === 'number' ? 'numeric-output' : ''}>{String(value)}</p>
          )}
        </section>
      ))}
    </div>
  );
}
