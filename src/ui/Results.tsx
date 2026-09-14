import { useState } from 'react';
import { ArrowLeft, Play, CheckCircle2, Download } from 'lucide-react';
import report from '../../benchmark-results.json';
import { compile } from '../compiler/compile';
import { execute } from '../runtime/execute';
import { stable } from '../core/stable';
import type { Program } from '../core/types';
const programs = import.meta.glob('../../benchmarks/basic-programming/*/semantic-program.json', {
  eager: true,
  import: 'default',
}) as Record<string, Program>;
const refs = import.meta.glob('../../benchmarks/basic-programming/*/reference.ts', {
  eager: true,
}) as Record<string, { reference: (input: any) => unknown }>;
const generated = import.meta.glob('../../generated/*.ts', { eager: true }) as Record<
  string,
  { run: (input: any) => unknown }
>;
export function Results({ onBack }: { onBack: () => void }) {
  const [live, setLive] = useState(''),
    [running, setRunning] = useState(false);
  const s = report.summary;
  async function recheck() {
    setRunning(true);
    setLive('Compiling programs and comparing outputs…');
    await new Promise((r) => setTimeout(r, 40));
    try {
      let passed = 0,
        total = 0;
      for (const [path, p] of Object.entries(programs)) {
        const ir = compile(p),
          reference = refs[path.replace('semantic-program.json', 'reference.ts')].reference,
          run = generated[`../../generated/${p.id}.ts`].run;
        for (const t of p.evaluations) {
          total++;
          const runtime = execute(ir, t.input);
          if (
            runtime.status === 'completed' &&
            stable(runtime.output) === stable(t.expect) &&
            stable(reference(t.input)) === stable(t.expect) &&
            stable(run(t.input)) === stable(t.expect)
          )
            passed++;
        }
      }
      setLive(
        `Browser recheck: ${passed}/${total} shared fixtures match runtime, reference and generated TypeScript. The committed snapshot below is unchanged.`,
      );
    } catch (e) {
      setLive(`Recheck failed: ${(e as Error).message}`);
    }
    setRunning(false);
  }
  return (
    <main className="results-page">
      <header className="results-header">
        <button onClick={onBack}>
          <ArrowLeft size={16} />
          Back to studio
        </button>
        <span>Semantic Studio / Research results</span>
        <button onClick={recheck} disabled={running}>
          <Play size={14} />
          {running ? 'Checking…' : 'Recheck in browser'}
        </button>
      </header>
      <div className="results-body">
        <div className="results-intro">
          <h1>
            What the prototype
            <br />
            can demonstrate.
          </h1>
          <p>
            Five small programs. Shared fixtures. Independent TypeScript references. Every number
            below comes from a reproducible benchmark artifact.
          </p>
        </div>
        {live && (
          <p className="notice" role="status">
            {live}
          </p>
        )}
        <div className="result-summary">
          <div>
            <CheckCircle2 size={20} />
            <h2>
              {s.semantic_passed} <span>/ {s.test_cases}</span>
            </h2>
            <p>Semantic runtime tests passed</p>
          </div>
          <div>
            <h2>
              {Math.round((s.output_equivalent / s.test_cases) * 100)}
              <span>%</span>
            </h2>
            <p>Output equivalence with references</p>
          </div>
          <div>
            <h2>
              {s.generated_equivalent}
              <span> / {s.test_cases}</span>
            </h2>
            <p>Runtime ↔ generated TypeScript</p>
          </div>
        </div>
        <h2>Representation and change</h2>
        <div className="result-measures">
          {[
            ['Programs compiled', `${s.compiled} / ${s.tasks}`],
            ['Projection round trips', `${s.roundtrip_passed} / ${s.tasks}`],
            ['Injected regressions detected', `${s.mutations_detected} / ${s.tasks}`],
            ['Blast-radius precision', `${(s.blast_radius.precision * 100).toFixed(1)}%`],
            ['Blast-radius recall', `${(s.blast_radius.recall * 100).toFixed(1)}%`],
          ].map(([a, b]) => (
            <div key={a}>
              <span>{a}</span>
              <strong>{b}</strong>
            </div>
          ))}
        </div>
        <p className="measure-note">
          Static reachability predicted {s.blast_radius.predicted_tests} affected tests;{' '}
          {s.blast_radius.actually_touched_tests} execution paths actually touched the changed
          blocks. Overestimation is reported, not removed.
        </p>
        <h2>Basic programming benchmark</h2>
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                <th>Program</th>
                <th>Passed</th>
                <th>Blocks</th>
                <th>Edges</th>
                <th>Constraints</th>
                <th>Depth</th>
                <th>Generated LOC</th>
              </tr>
            </thead>
            <tbody>
              {report.programs.map((p) => (
                <tr key={p.task}>
                  <td>{p.task.replaceAll('_', ' ')}</td>
                  <td className="pass-text">
                    {p.tests.filter((t) => t.semantic_passed).length} / {p.tests.length}
                  </td>
                  <td>{p.metrics.semantic_blocks}</td>
                  <td>{p.metrics.edges}</td>
                  <td>{p.metrics.constraints}</td>
                  <td>{p.metrics.max_graph_depth}</td>
                  <td>{p.metrics.generated_loc}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <h2>Mutation detection</h2>
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                <th>Intentional change</th>
                <th>Detected</th>
                <th>Predicted / touched</th>
                <th>Regressions</th>
                <th>Precision</th>
              </tr>
            </thead>
            <tbody>
              {report.mutations.map((m) => (
                <tr key={m.task}>
                  <td>{m.mutation}</td>
                  <td className="pass-text">{m.mutation_detected ? 'Yes' : 'No'}</td>
                  <td>
                    {m.affected_tests_predicted} / {m.affected_tests_actual}
                  </td>
                  <td>{m.regressions}</td>
                  <td>{(m.precision * 100).toFixed(1)}%</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="methodology">
          <h2>Reproduce, then question.</h2>
          <pre>
            make install{`\n`}make test{`\n`}make benchmark{`\n`}make verify
          </pre>
          <p>{report.methodology}</p>
          <p>
            These tasks favor rules and small acyclic graphs. They do not establish general-purpose
            completeness, usability at scale, or an ability to measure technical competence.
          </p>
          <a href="/results/benchmark-results.json" download>
            <Download size={15} />
            Download measured results
          </a>
        </div>
      </div>
    </main>
  );
}
