import { useEffect, useState } from 'react';
import { ArrowDownRight, ArrowUpRight, GitBranch, Save, Trash2 } from 'lucide-react';
import type { Block, Program, Trace } from '../core/types';
import { impact, semanticDiff, type TestResult } from '../core/analysis';
import { generatedBlock } from '../compiler/generate';
import { compile } from '../compiler/compile';
const tabs = ['Intent', 'Contract', 'Logic', 'Examples', 'Tests', 'History', 'Generated'];
export function Inspector({
  program,
  block,
  onSave,
  onDelete,
  history,
  tests,
  onTest,
  trace,
}: {
  program: Program;
  block: Block;
  onSave: (b: Block) => void;
  onDelete: () => void;
  history: Program[];
  tests: TestResult[];
  onTest: (r: TestResult) => void;
  trace: Trace | null;
}) {
  const [tab, setTab] = useState('Logic'),
    [draft, setDraft] = useState<Block>(structuredClone(block)),
    [json, setJson] = useState(''),
    [error, setError] = useState('');
  useEffect(() => {
    setDraft(structuredClone(block));
    setError('');
  }, [block]);
  useEffect(() => {
    setJson(
      JSON.stringify(
        tab === 'Contract'
          ? { inputs: draft.inputs, outputs: draft.outputs, bindings: draft.bindings }
          : tab === 'Examples'
            ? draft.examples
            : draft.config,
        null,
        2,
      ),
    );
  }, [block, tab]);
  const radius = impact(program, block.id),
    events = trace?.events.filter((e) => e.blockId === block.id) ?? [];
  const save = () => {
    try {
      const next = structuredClone(draft);
      if (tab === 'Contract') Object.assign(next, JSON.parse(json));
      else if (tab === 'Examples') next.examples = JSON.parse(json);
      else if (
        tab === 'Logic' &&
        next.kind !== 'decision' &&
        next.kind !== 'function' &&
        next.kind !== 'constraint'
      )
        next.config = JSON.parse(json);
      onSave(next);
      setError('');
    } catch (e) {
      setError((e as Error).message);
    }
  };
  const historyChanges = history.slice(1).flatMap((p, i) =>
    semanticDiff(history[i], p)
      .filter((c) => c.blockId === block.id)
      .map((c) => ({ ...c, version: p.version })),
  );
  return (
    <aside className="inspector">
      <div className="inspector-title">
        <div className={`kind-label ${block.kind}`}>{block.kind}</div>
        <span>Block v{block.version}</span>
      </div>
      <h2>{block.name}</h2>
      <code className="block-id">{block.id}</code>
      <div className="inspector-tabs" role="tablist" aria-label="Block inspector">
        {tabs.map((t) => (
          <button
            role="tab"
            aria-selected={tab === t}
            className={tab === t ? 'active' : ''}
            key={t}
            onClick={() => setTab(t)}
          >
            {t}
          </button>
        ))}
      </div>
      <div className="inspector-content">
        {tab === 'Intent' && (
          <>
            <label>
              Block name
              <input
                value={draft.name}
                onChange={(e) => setDraft({ ...draft, name: e.target.value })}
              />
            </label>
            <label>
              Intent
              <textarea
                rows={5}
                value={draft.intent}
                onChange={(e) => setDraft({ ...draft, intent: e.target.value })}
              />
            </label>
            <label>
              Capability group
              <input
                value={draft.group}
                onChange={(e) => setDraft({ ...draft, group: e.target.value })}
              />
            </label>
            <label>
              Execute only when
              <input
                value={draft.enabledWhen ?? ''}
                placeholder="Always"
                onChange={(e) => {
                  const b = { ...draft };
                  if (e.target.value) b.enabledWhen = e.target.value;
                  else delete b.enabledWhen;
                  setDraft(b);
                }}
              />
            </label>
            <label>
              On failure, route to block
              <input
                value={draft.failure?.route_to ?? ''}
                placeholder="Stop with structured failure"
                onChange={(e) => {
                  const b = { ...draft };
                  if (e.target.value) b.failure = { route_to: e.target.value };
                  else delete b.failure;
                  setDraft(b);
                }}
              />
            </label>
          </>
        )}
        {tab === 'Contract' && (
          <>
            <p className="muted">
              Typed ports and program-input bindings. Graph connections supply the remaining inputs.
            </p>
            <textarea
              className="code-editor"
              rows={18}
              value={json}
              onChange={(e) => setJson(e.target.value)}
              aria-label="Contract JSON"
              spellCheck={false}
            />
          </>
        )}
        {tab === 'Logic' && (
          <>
            <p className="muted">
              {draft.kind === 'decision'
                ? 'Rules are evaluated in order. The first match determines the output.'
                : draft.kind === 'function'
                  ? 'Safe expressions compile deterministically. No arbitrary code execution.'
                  : draft.kind === 'effect'
                    ? 'This effect only emits a simulated receipt.'
                    : draft.kind === 'model'
                      ? 'A deterministic keyword mock stands in for a probabilistic model.'
                      : 'This invariant is checked before each attached block executes.'}
            </p>
            {draft.kind === 'decision' && (
              <div className="rules">
                {draft.config.rules.map((r, i) => (
                  <div className="rule" key={i}>
                    <span className="rule-number">{String(i + 1).padStart(2, '0')}</span>
                    <div>
                      <label>
                        {r.when === undefined ? 'Otherwise' : 'When'}
                        {r.when !== undefined && (
                          <textarea
                            aria-label={`Rule ${i + 1} condition`}
                            rows={r.when.length > 65 ? 3 : 2}
                            value={r.when}
                            onChange={(e) => {
                              const b = structuredClone(draft);
                              if (b.kind === 'decision') b.config.rules[i].when = e.target.value;
                              setDraft(b);
                            }}
                            spellCheck={false}
                          />
                        )}
                      </label>
                      <label className="then">
                        <ArrowDownRight size={13} /> then
                        <input
                          aria-label={`Rule ${i + 1} value`}
                          value={r.value}
                          onChange={(e) => {
                            const b = structuredClone(draft);
                            if (b.kind === 'decision') b.config.rules[i].value = e.target.value;
                            setDraft(b);
                          }}
                          spellCheck={false}
                        />
                      </label>
                    </div>
                  </div>
                ))}
                <button
                  className="text-button"
                  onClick={() => {
                    const b = structuredClone(draft);
                    if (b.kind === 'decision')
                      b.config.rules.splice(-1, 0, {
                        when: 'false',
                        value: b.config.rules.at(-1)!.value,
                      });
                    setDraft(b);
                  }}
                >
                  + Add rule before otherwise
                </button>
              </div>
            )}
            {draft.kind === 'function' &&
              Object.entries(draft.config.expressions).map(([k, v]) => (
                <label key={k}>
                  {k}
                  <textarea
                    className="expression"
                    rows={3}
                    value={v}
                    onChange={(e) => {
                      const b = structuredClone(draft);
                      if (b.kind === 'function') b.config.expressions[k] = e.target.value;
                      setDraft(b);
                    }}
                  />
                </label>
              ))}
            {draft.kind === 'constraint' && (
              <>
                <label>
                  Assertion
                  <textarea
                    className="expression"
                    value={draft.config.predicate}
                    onChange={(e) => {
                      const b = structuredClone(draft);
                      if (b.kind === 'constraint') b.config.predicate = e.target.value;
                      setDraft(b);
                    }}
                  />
                </label>
                <label>
                  Failure message
                  <textarea
                    value={draft.config.message}
                    onChange={(e) => {
                      const b = structuredClone(draft);
                      if (b.kind === 'constraint') b.config.message = e.target.value;
                      setDraft(b);
                    }}
                  />
                </label>
                <p>Applies to {draft.config.appliesTo.join(', ')}</p>
              </>
            )}
            {(draft.kind === 'model' || draft.kind === 'effect') && (
              <textarea
                className="code-editor"
                rows={15}
                aria-label="Block configuration"
                value={json}
                onChange={(e) => setJson(e.target.value)}
              />
            )}
          </>
        )}
        {tab === 'Examples' && (
          <>
            <p className="muted">
              Each example has an id, name, input and expected output. Examples run as block
              evaluations.
            </p>
            <textarea
              className="code-editor"
              rows={16}
              value={json}
              onChange={(e) => setJson(e.target.value)}
              aria-label="Examples JSON"
            />
          </>
        )}
        {['Intent', 'Contract', 'Logic', 'Examples'].includes(tab) && (
          <button className="primary save-button" onClick={save}>
            <Save size={14} />
            Save changes
          </button>
        )}
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        {tab === 'Tests' && (
          <>
            <p className="muted">
              Tests potentially affected by this block. Select any case to inspect its execution.
            </p>
            {tests
              .filter((t) => radius.tests.includes(t.id))
              .map((t) => (
                <button className="inspector-test" key={t.id} onClick={() => onTest(t)}>
                  <span className={t.passed ? 'pass-text' : 'fail-text'}>
                    {t.passed ? 'PASS' : 'FAIL'}
                  </span>
                  {t.name}
                </button>
              ))}
          </>
        )}
        {tab === 'History' && (
          <>
            {historyChanges.length ? (
              historyChanges.map((c, i) => (
                <div className="history-change" key={i}>
                  <strong>
                    v{c.version} · {c.field}
                  </strong>
                  <pre className="before">{JSON.stringify(c.before, null, 2)}</pre>
                  <pre className="after">{JSON.stringify(c.after, null, 2)}</pre>
                </div>
              ))
            ) : (
              <p className="muted">No semantic changes to this block yet.</p>
            )}
          </>
        )}
        {tab === 'Generated' && (
          <>
            <p className="muted">
              Read-only compiler output. Full runnable source is available in the Generated
              projection.
            </p>
            <pre>
              {(() => {
                const s = compile(program).steps.find((s) => s.id === block.id);
                return s
                  ? generatedBlock(s)
                  : `// semantic-block: ${block.id}\n// Invariant emitted before each attached block.`;
              })()}
            </pre>
          </>
        )}
        <div className="impact-panel">
          <h3>
            <GitBranch size={15} />
            Blast radius
          </h3>
          <div className="impact-directions">
            <span>
              <ArrowUpRight size={13} />
              {radius.upstream.length} upstream
            </span>
            <span>
              <ArrowDownRight size={13} />
              {radius.downstream.length} downstream
            </span>
          </div>
          <dl>
            <div>
              <dt>Affected tests</dt>
              <dd>{radius.tests.length}</dd>
            </div>
            <div>
              <dt>Simulated effects</dt>
              <dd>{radius.effects.length}</dd>
            </div>
            <div>
              <dt>Constraints</dt>
              <dd>{radius.constraints.length}</dd>
            </div>
          </dl>
          <p className="muted small">
            Conservative static reachability. Highlighted blocks may be affected.
          </p>
        </div>
        {events.length > 0 && (
          <div className="block-trace">
            <h3>In run v{trace!.programVersion}</h3>
            {events.map((e, i) => (
              <div key={i}>
                <p className={e.status === 'failed' ? 'fail-text' : 'muted'}>{e.reason}</p>
                <pre>
                  {JSON.stringify({ input: e.input, output: e.output, checks: e.checks }, null, 2)}
                </pre>
              </div>
            ))}
          </div>
        )}
        <button className="text-button delete-button" onClick={onDelete}>
          <Trash2 size={13} />
          Delete block
        </button>
      </div>
    </aside>
  );
}
