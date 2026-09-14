import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Braces,
  Network,
  Code2,
  Play,
  Check,
  ChevronDown,
  Plus,
  FlaskConical,
  GitBranch,
  ArrowRight,
  AlertCircle,
  X,
  Download,
  RotateCcw,
  FileJson,
  CircleHelp,
  Layers,
  Settings2,
} from 'lucide-react';
import type { Connection } from '@xyflow/react';
import demo from '../demos/support-refund.json';
import fizzbuzz from '../benchmarks/basic-programming/fizzbuzz/semantic-program.json';
import shipping from '../benchmarks/basic-programming/shipping_price/semantic-program.json';
import access from '../benchmarks/basic-programming/access_control/semantic-program.json';
import orders from '../benchmarks/basic-programming/order_validation/semantic-program.json';
import refund from '../benchmarks/basic-programming/refund_eligibility/semantic-program.json';
import type { Program, Block, Trace } from './core/types';
import { compile } from './compiler/compile';
import { validate } from './compiler/validate';
import { generate } from './compiler/generate';
import { execute } from './runtime/execute';
import { impact, revise, runEvaluations, semanticDiff, type TestResult } from './core/analysis';
import { fromText, toText } from './core/projections';
import { Graph, type ZoomLevel } from './ui/Graph';
import { Inspector } from './ui/Inspector';
import { Results } from './ui/Results';
import './styles.css';
const builtins = [demo, fizzbuzz, shipping, access, orders, refund] as unknown as Program[];
const storageKey = 'semantic-studio.history.v1';
function loadHistory(): Record<string, Program[]> {
  try {
    const raw = localStorage.getItem(storageKey);
    if (raw) {
      const stored = JSON.parse(raw);
      for (const timeline of Object.values(stored) as Program[][]) {
        if (
          !Array.isArray(timeline) ||
          !timeline.length ||
          timeline.some((p) => validate(p).length)
        )
          throw new Error('Invalid saved program');
      }
      return stored;
    }
  } catch {}
  return {};
}
function download(name: string, source: string) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([source], { type: 'text/plain' }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
export default function App() {
  const [histories, setHistories] = useState(loadHistory),
    [programId, setProgramId] = useState('support_refund');
  const history = histories[programId] ?? [builtins.find((p) => p.id === programId)!],
    program = history.at(-1)!;
  const [selected, setSelected] = useState('refund_decision'),
    [projection, setProjection] = useState('Graph'),
    [level, setLevel] = useState<ZoomLevel>('Blocks'),
    [bottom, setBottom] = useState('Evaluations'),
    [error, setError] = useState(''),
    [notice, setNotice] = useState(''),
    [text, setText] = useState(''),
    [trace, setTrace] = useState<Trace | null>(null),
    [activeIndex, setActiveIndex] = useState(-1),
    [playing, setPlaying] = useState(false),
    [why, setWhy] = useState(false),
    [input, setInput] = useState(JSON.stringify(demo.evaluations[3].input, null, 2)),
    [results, setResults] = useState(location.pathname === '/results'),
    [newKind, setNewKind] = useState<Block['kind']>('function');
  const tests = useMemo(() => runEvaluations(program), [program]),
    passed = tests.filter((t) => t.passed).length;
  const ir = useMemo(() => compile(program), [program]),
    source = useMemo(() => generate(ir), [ir]);
  const selectedBlock = program.blocks.find((b) => b.id === selected) ?? program.blocks[0];
  const previous = history.at(-2),
    diff = previous ? semanticDiff(previous, program) : [];
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);
  useEffect(() => {
    try {
      localStorage.setItem(storageKey, JSON.stringify(histories));
    } catch {
      setNotice('Browser storage is full. Export your AST to preserve these edits.');
    }
  }, [histories]);
  useEffect(() => {
    setText(toText(program));
  }, [program]);
  useEffect(() => {
    const onPop = () => setResults(location.pathname === '/results');
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);
  useEffect(
    () => () => {
      if (timer.current) clearInterval(timer.current);
    },
    [],
  );
  const testCounts = useMemo(
    () =>
      Object.fromEntries(
        program.blocks.map((b) => {
          const relevant = tests.filter((t) =>
            t.trace.events.some((e) => e.blockId === b.id && e.status !== 'skipped'),
          );
          return [
            b.id,
            { passed: relevant.filter((t) => t.passed).length, total: relevant.length },
          ];
        }),
      ),
    [program, tests],
  );
  function commit(candidate: Program) {
    const issues = validate(candidate);
    if (issues.length) {
      setError(issues.slice(0, 8).join('\n'));
      return false;
    }
    const next = revise(program, candidate);
    setHistories((h) => ({ ...h, [programId]: [...history, next] }));
    setError('');
    setNotice(`Saved v${next.version}. Evaluations rerun automatically.`);
    return true;
  }
  function switchProgram(id: string) {
    setProgramId(id);
    const p = (histories[id] ?? [builtins.find((p) => p.id === id)!]).at(-1)!;
    setSelected(p.blocks.find((b) => b.kind === 'decision')?.id ?? p.blocks[0]?.id);
    setTrace(null);
    setBottom('Evaluations');
    setInput(JSON.stringify(p.evaluations[0]?.input ?? {}, null, 2));
    setError('');
    setNotice('');
    setPlaying(false);
    if (timer.current) clearInterval(timer.current);
  }
  function showResults(value: boolean) {
    window.history.pushState({}, '', value ? '/results' : '/');
    setResults(value);
  }
  function showTrace(run: Trace, animate = true) {
    if (timer.current) clearInterval(timer.current);
    setTrace(run);
    setBottom('Execution trace');
    setProjection('Graph');
    setWhy(false);
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (!animate || reduced) {
      setActiveIndex(run.events.length - 1);
      setPlaying(false);
      return;
    }
    setActiveIndex(-1);
    setPlaying(true);
    let index = -1;
    timer.current = setInterval(() => {
      index++;
      setActiveIndex(index);
      if (run.events[index]?.status !== 'skipped')
        setSelected(run.events[index]?.blockId ?? selected);
      if (index >= run.events.length - 1) {
        clearInterval(timer.current!);
        setPlaying(false);
      }
    }, 330);
  }
  function runInput() {
    try {
      showTrace(execute(ir, JSON.parse(input)));
      setError('');
    } catch (e) {
      setError(`Run input: ${(e as Error).message}`);
      setBottom('Input');
    }
  }
  function testTrace(test: TestResult) {
    setInput(JSON.stringify(test.trace.input, null, 2));
    showTrace(test.trace);
  }
  function connect(c: Connection) {
    if (!c.source || !c.target || !c.sourceHandle || !c.targetHandle) return;
    const p = structuredClone(program),
      target = p.blocks.find((b) => b.id === c.target)!;
    p.edges = p.edges.filter((e) => !(e.to.block === c.target && e.to.input === c.targetHandle));
    delete target.bindings[c.targetHandle];
    p.edges.push({
      id: `edge_${p.version}_${p.edges.length}`,
      from: { block: c.source, output: c.sourceHandle },
      to: { block: c.target, input: c.targetHandle },
    });
    commit(p);
  }
  function addBlock() {
    const p = structuredClone(program),
      id = `${newKind}_${p.version}_${p.blocks.length}`,
      base = {
        id,
        version: 1,
        name: `New ${newKind}`,
        kind: newKind,
        group: 'Custom capability',
        intent: 'Describe the intended behavior.',
        inputs: {},
        outputs: {},
        bindings: {},
        constraints: [],
        examples: [],
        evaluations: [],
        position: { x: 420, y: 120 },
      };
    let b: Block;
    if (newKind === 'function')
      b = {
        ...base,
        kind: 'function',
        outputs: { result: { type: 'Number' } },
        config: { expressions: { result: '0' } },
      };
    else if (newKind === 'decision')
      b = {
        ...base,
        kind: 'decision',
        outputs: { result: { type: 'Text' } },
        config: { output: 'result', rules: [{ value: '"pending"' }] },
      };
    else if (newKind === 'effect')
      b = {
        ...base,
        kind: 'effect',
        outputs: { receipt: { type: 'Object' } },
        config: { effect: 'simulation', payload: {} },
      };
    else if (newKind === 'constraint') {
      b = {
        ...base,
        kind: 'constraint',
        config: { predicate: 'true', message: 'Describe the invariant.', appliesTo: [] },
      };
      p.constraints.push(id);
    } else {
      const input = Object.entries(p.inputs).find(([, v]) => v.type === 'Text');
      if (!input) {
        setError(
          'MODEL requires a Text program input. Add one in the Semantic text projection first.',
        );
        return;
      }
      b = {
        ...base,
        kind: 'model',
        inputs: { request: { type: 'Text' } },
        outputs: { category: { type: 'Text' } },
        bindings: { request: input[0] },
        config: {
          provider: 'mock',
          strategy: 'keyword-classifier',
          input: 'request',
          output: 'category',
          labels: {},
          fallback: 'unknown',
        },
      };
    }
    p.blocks.push(b);
    if (commit(p)) {
      setSelected(id);
      setLevel('Contract');
    }
  }
  function newProgram() {
    const id = `program_${Date.now()}`;
    const p: Program = {
      schemaVersion: '1.0',
      id,
      version: 1,
      name: 'Untitled program',
      description: 'A new semantic experiment.',
      inputs: { n: { type: 'Number' } },
      blocks: [
        {
          id: 'transform',
          kind: 'function',
          version: 1,
          name: 'Transform input',
          group: 'Compute',
          intent: 'Return the supplied number.',
          inputs: { n: { type: 'Number' } },
          outputs: { result: { type: 'Number' } },
          bindings: { n: 'n' },
          constraints: [],
          examples: [],
          evaluations: [],
          config: { expressions: { result: 'n' } },
          position: { x: 180, y: 120 },
        },
      ],
      edges: [],
      constraints: [],
      evaluations: [
        { id: 'first_case', name: 'First case', input: { n: 1 }, expect: { result: 1 } },
      ],
      outputs: { result: [{ block: 'transform', output: 'result' }] },
    };
    setHistories((h) => ({ ...h, [id]: [p] }));
    setProgramId(id);
    setSelected('transform');
    setInput('{"n":1}');
    setTrace(null);
    setProjection('Graph');
  }
  if (results) return <Results onBack={() => showResults(false)} />;
  return (
    <div className="app">
      <header className="topbar">
        <a
          className="brand"
          href="/"
          onClick={(e) => {
            e.preventDefault();
            showResults(false);
          }}
        >
          <span className="brand-symbol">
            <Braces size={21} />
          </span>
          Semantic Studio<span className="prototype">Research prototype</span>
        </a>
        <div className="topbar-right">
          <span className="local-status">
            <span className="status-dot" />
            Local workspace
          </span>
          <button onClick={() => showResults(true)}>
            <FlaskConical size={15} />
            Benchmark results
            <ArrowRight size={14} />
          </button>
        </div>
      </header>
      <div className="workspace">
        <nav className="sidebar" aria-label="Programs">
          <div className="sidebar-heading">
            Workspace
            <button className="icon-button" aria-label="New program" onClick={newProgram}>
              <Plus size={15} />
            </button>
          </div>
          <div className="nav-section-label">DEMO</div>
          <button
            className={`program-link ${programId === 'support_refund' ? 'active' : ''}`}
            onClick={() => switchProgram('support_refund')}
          >
            <Network size={16} />
            <span>
              Support Refund<span className="nav-subtext">An intentional regression</span>
            </span>
          </button>
          <div className="nav-section-label">BASIC PROGRAMMING</div>
          {builtins.slice(1).map((p) => (
            <button
              className={`program-link ${programId === p.id ? 'active' : ''}`}
              key={p.id}
              onClick={() => switchProgram(p.id)}
            >
              <Braces size={15} />
              <span>{p.name}</span>
            </button>
          ))}
          {Object.keys(histories)
            .filter((id) => !builtins.some((p) => p.id === id))
            .map((id) => (
              <button
                className={`program-link ${programId === id ? 'active' : ''}`}
                key={id}
                onClick={() => switchProgram(id)}
              >
                <Braces size={15} />
                {histories[id].at(-1)!.name}
              </button>
            ))}
          <div className="sidebar-bottom">
            <div className="ast-note">
              <Layers size={18} />
              <strong>One source of truth.</strong>
              <p>Every view is a projection of the same typed semantic AST.</p>
            </div>
            <button
              onClick={() => download(`${program.id}.json`, JSON.stringify(program, null, 2))}
            >
              <Download size={14} />
              Export program AST
            </button>
          </div>
        </nav>
        <main className="studio">
          <div className="program-header">
            <div>
              <div className="breadcrumb">
                Programs <span>/</span>{' '}
                {programId === 'support_refund' ? 'Demo' : 'Basic programming'}
              </div>
              <h1>
                {program.name}
                <span className="version">v{program.version}</span>
              </h1>
            </div>
            <div className="program-actions">
              <span className="compiled">
                <Check size={13} />
                Compiled
              </span>
              <button
                onClick={() => {
                  setBottom('Evaluations');
                  setNotice(`Evaluations complete: ${passed}/${tests.length} pass.`);
                }}
              >
                <FlaskConical size={15} />
                Run tests
              </button>
              <button className="primary" onClick={runInput} disabled={playing}>
                <Play size={14} />
                {playing ? 'Running…' : 'Run program'}
              </button>
            </div>
          </div>
          <div className="projection-toolbar">
            <div className="projection-tabs" role="tablist" aria-label="Program projection">
              {[
                ['Graph', Network],
                ['Semantic text', Braces],
                ['Generated', Code2],
                ['Execution IR', FileJson],
              ].map(([name, Icon]) => {
                const LabelIcon = Icon as typeof Network;
                return (
                  <button
                    role="tab"
                    aria-selected={projection === name}
                    key={name as string}
                    className={projection === name ? 'active' : ''}
                    onClick={() => setProjection(name as string)}
                  >
                    <LabelIcon size={14} />
                    {name as string}
                  </button>
                );
              })}
            </div>
            <div className="add-block">
              <select
                aria-label="New block kind"
                value={newKind}
                onChange={(e) => setNewKind(e.target.value as Block['kind'])}
              >
                {['function', 'decision', 'model', 'effect', 'constraint'].map((k) => (
                  <option key={k} value={k}>
                    {k.toUpperCase()}
                  </option>
                ))}
              </select>
              <button onClick={addBlock}>
                <Plus size={14} />
                Add block
              </button>
            </div>
          </div>
          {error && (
            <div className="error-banner" role="alert">
              <AlertCircle size={16} />
              <pre>{error}</pre>
              <button
                className="icon-button"
                aria-label="Dismiss error"
                onClick={() => setError('')}
              >
                <X size={16} />
              </button>
            </div>
          )}
          <div className="editor-layout">
            <div className="editor-main">
              {projection === 'Graph' ? (
                <Graph
                  key={`${program.id}_${level}`}
                  program={program}
                  selected={selectedBlock?.id ?? ''}
                  onSelect={setSelected}
                  level={level}
                  onLevel={setLevel}
                  trace={trace}
                  activeIndex={activeIndex}
                  onChange={commit}
                  onConnect={connect}
                  testCounts={testCounts}
                />
              ) : (
                <div className="source-panel">
                  <div className="source-heading">
                    <span>
                      {projection === 'Semantic text'
                        ? 'Structured semantic language · editable'
                        : projection === 'Generated'
                          ? 'TypeScript · generated · read-only'
                          : 'Compiled IR · immutable · read-only'}
                    </span>
                    {projection === 'Semantic text' ? (
                      <button
                        className="primary"
                        onClick={() => {
                          try {
                            commit(fromText(text));
                          } catch (e) {
                            setError((e as Error).message);
                          }
                        }}
                      >
                        <Check size={14} />
                        Apply to AST
                      </button>
                    ) : (
                      <button
                        onClick={() =>
                          download(
                            projection === 'Generated'
                              ? `${program.id}.ts`
                              : `${program.id}.ir.json`,
                            projection === 'Generated' ? source : JSON.stringify(ir, null, 2),
                          )
                        }
                      >
                        <Download size={14} />
                        Export
                      </button>
                    )}
                  </div>
                  {projection === 'Semantic text' ? (
                    <textarea
                      className="semantic-editor"
                      value={text}
                      onChange={(e) => setText(e.target.value)}
                      spellCheck={false}
                      aria-label="Semantic program text"
                    />
                  ) : (
                    <pre className="generated-source">
                      {projection === 'Generated' ? source : JSON.stringify(ir, null, 2)}
                    </pre>
                  )}
                </div>
              )}
              <section className="debug-panel">
                <div className="debug-tabs">
                  {['Evaluations', 'Execution trace', 'Semantic diff', 'Input'].map((t) => (
                    <button
                      className={bottom === t ? 'active' : ''}
                      key={t}
                      onClick={() => setBottom(t)}
                    >
                      {t}
                      {t === 'Evaluations' && (
                        <span className={passed === tests.length ? 'count good' : 'count bad'}>
                          {passed}/{tests.length}
                        </span>
                      )}
                      {t === 'Semantic diff' && diff.length > 0 && (
                        <span className="count">{diff.length}</span>
                      )}
                    </button>
                  ))}
                  <span className="debug-status">
                    {playing
                      ? 'Replaying execution'
                      : notice || 'Evaluations run on every saved edit'}
                  </span>
                </div>
                <div className="debug-content">
                  {bottom === 'Evaluations' && (
                    <>
                      <div className="evaluation-summary">
                        <span>
                          <strong>{passed} passed</strong> ·{' '}
                          <span className={passed < tests.length ? 'fail-text' : ''}>
                            {tests.length - passed} failed
                          </span>
                        </span>
                        <span>
                          Select a case to trace its behavior
                          <ArrowRight size={13} />
                        </span>
                      </div>
                      <table className="tests-table">
                        <thead>
                          <tr>
                            <th>Evaluation</th>
                            <th>Result</th>
                            <th>Expected</th>
                            <th>Actual</th>
                            <th />
                          </tr>
                        </thead>
                        <tbody>
                          {[...tests]
                            .sort((a, b) => Number(a.passed) - Number(b.passed))
                            .map((t) => (
                              <tr key={t.id} className={t.passed ? '' : 'failed-row'}>
                                <td>
                                  <button onClick={() => testTrace(t)}>{t.name}</button>
                                </td>
                                <td>
                                  <span className={t.passed ? 'test-pass' : 'test-fail'}>
                                    {t.passed ? 'PASS' : 'FAIL'}
                                  </span>
                                </td>
                                <td>
                                  <code>{JSON.stringify(t.expected)}</code>
                                </td>
                                <td>
                                  <code>{JSON.stringify(t.actual)}</code>
                                </td>
                                <td>
                                  <button
                                    className="icon-button"
                                    aria-label={`Trace ${t.name}`}
                                    onClick={() => testTrace(t)}
                                  >
                                    <ArrowRight size={14} />
                                  </button>
                                </td>
                              </tr>
                            ))}
                        </tbody>
                      </table>
                    </>
                  )}
                  {bottom === 'Execution trace' && (
                    <>
                      {trace ? (
                        <>
                          <div className="trace-heading">
                            <span>
                              Program v{trace.programVersion} · IR <code>{trace.irHash}</code> ·{' '}
                              <strong
                                className={trace.status === 'failed' ? 'fail-text' : 'pass-text'}
                              >
                                {trace.status}
                              </strong>
                              {trace.programVersion !== program.version && (
                                <span className="historical"> Historical run</span>
                              )}
                            </span>
                            <button
                              className={why ? 'active' : ''}
                              onClick={() => {
                                setWhy(!why);
                                setActiveIndex(trace.events.length - 1);
                              }}
                            >
                              <CircleHelp size={14} />
                              WHY?
                            </button>
                            <button onClick={() => showTrace(trace)}>
                              <RotateCcw size={13} />
                              Replay
                            </button>
                          </div>
                          {trace.error && <p className="error">{trace.error}</p>}
                          {why && (
                            <div className="why-output">
                              <strong>Final output and provenance</strong>
                              <pre>{JSON.stringify(trace.output, null, 2)}</pre>
                              {Object.entries(trace.outputOrigins).map(([key, origin]) => (
                                <p key={key}>
                                  <code>{key}</code> ← {origin}
                                </p>
                              ))}
                            </div>
                          )}
                          <div className="trace-list">
                            {trace.events
                              .filter((e, i) => (why || e.status !== 'skipped') && i <= activeIndex)
                              .map((e, i) => (
                                <button
                                  key={`${e.blockId}_${i}`}
                                  className={`trace-step ${selected === e.blockId ? 'selected' : ''}`}
                                  onClick={() => {
                                    setSelected(e.blockId);
                                    setProjection('Graph');
                                  }}
                                >
                                  <span className={`trace-status ${e.status}`}>{e.status}</span>
                                  <strong>
                                    {program.blocks.find((b) => b.id === e.blockId)?.name ??
                                      e.blockId}
                                  </strong>
                                  <span className="trace-detail">
                                    {e.reason}
                                    <code>
                                      {JSON.stringify(e.input)} → {JSON.stringify(e.output)}
                                    </code>
                                    {e.checks.map((c) => (
                                      <span
                                        key={c.constraintId}
                                        className={c.passed ? 'pass-text' : 'fail-text'}
                                      >
                                        {c.constraintId}: {c.passed ? 'passed' : 'FAILED'}
                                      </span>
                                    ))}
                                  </span>
                                  <span className="trace-meta">
                                    v{e.blockVersion}
                                    <br />
                                    {e.latencyMs} ms
                                    <br />
                                    {e.mode}
                                  </span>
                                </button>
                              ))}
                          </div>
                        </>
                      ) : (
                        <div className="empty-state">
                          <Play size={22} />
                          <strong>No execution yet</strong>
                          <p>Run the program or select an evaluation to inspect its path.</p>
                          <button onClick={runInput}>Run program</button>
                        </div>
                      )}
                    </>
                  )}
                  {bottom === 'Semantic diff' && (
                    <>
                      {previous ? (
                        <>
                          <div className="diff-heading">
                            <strong>
                              v{previous.version} → v{program.version}
                            </strong>
                            <span>
                              {runEvaluations(previous).filter((t) => t.passed).length}/
                              {tests.length} before → {passed}/{tests.length} after
                            </span>
                            <button
                              onClick={() => {
                                const historical =
                                  runEvaluations(previous).find((t) => !t.passed) ??
                                  runEvaluations(previous)[0];
                                if (historical) testTrace(historical);
                              }}
                            >
                              <Play size={13} />
                              Trace previous case
                            </button>
                            <button onClick={() => commit(previous)}>
                              <RotateCcw size={13} />
                              Restore previous as new version
                            </button>
                          </div>
                          {diff.length ? (
                            diff.map((c, i) => (
                              <div className="diff-row" key={i}>
                                <button onClick={() => setSelected(c.blockId)}>
                                  <GitBranch size={14} />
                                  {c.blockId}
                                </button>
                                <code>{c.field}</code>
                                <pre className="before">{JSON.stringify(c.before, null, 2)}</pre>
                                <ArrowRight size={15} />
                                <pre className="after">{JSON.stringify(c.after, null, 2)}</pre>
                              </div>
                            ))
                          ) : (
                            <p className="muted">
                              Layout-only edit. Executable meaning is unchanged.
                            </p>
                          )}
                        </>
                      ) : (
                        <div className="empty-state">
                          <GitBranch size={22} />
                          <strong>No changes yet</strong>
                          <p>
                            Edit a block or the semantic text to compare meanings across versions.
                          </p>
                        </div>
                      )}
                    </>
                  )}
                  {bottom === 'Input' && (
                    <div className="input-panel">
                      <div>
                        <label htmlFor="run-input">Program input</label>
                        <p className="muted">
                          JSON matching the program contract. Nullable inputs may be omitted or
                          supplied as null.
                        </p>
                        <button className="primary" onClick={runInput}>
                          <Play size={14} />
                          Run this input
                        </button>
                      </div>
                      <textarea
                        id="run-input"
                        value={input}
                        onChange={(e) => setInput(e.target.value)}
                        className="code-editor"
                        rows={9}
                        spellCheck={false}
                      />
                    </div>
                  )}
                </div>
              </section>
            </div>
            {selectedBlock && (
              <Inspector
                key={selectedBlock.id}
                program={program}
                block={selectedBlock}
                onSave={(b) => {
                  const p = structuredClone(program);
                  p.blocks = p.blocks.map((old) => (old.id === b.id ? b : old));
                  commit(p);
                }}
                onDelete={() => {
                  const p = structuredClone(program);
                  p.blocks = p.blocks.filter((b) => b.id !== selectedBlock.id);
                  p.edges = p.edges.filter(
                    (e) => e.from.block !== selectedBlock.id && e.to.block !== selectedBlock.id,
                  );
                  p.constraints = p.constraints.filter((id) => id !== selectedBlock.id);
                  for (const b of p.blocks)
                    b.constraints = b.constraints.filter((id) => id !== selectedBlock.id);
                  commit(p);
                }}
                history={history}
                tests={tests}
                onTest={testTrace}
                trace={trace}
              />
            )}
          </div>
          <footer className="statusbar">
            <span>
              <span className="status-dot" />
              Semantic AST v{program.version}
              <span className="status-divider">|</span>
              {program.blocks.length} blocks<span className="status-divider">|</span>
              {program.edges.length} connections
            </span>
            <span>
              MODEL: deterministic mock<span className="status-divider">|</span>Effects: simulated
            </span>
          </footer>
        </main>
      </div>
    </div>
  );
}
