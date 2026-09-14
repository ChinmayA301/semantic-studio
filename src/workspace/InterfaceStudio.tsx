import { useState } from 'react';
import type { Workflow } from './types';
import { interfaceSpec, type InterfaceSpec } from './interface';
import { WorkflowApp } from './WorkflowApp';
export function InterfaceStudio({
  workflow,
  locked,
  onSave,
}: {
  workflow: Workflow;
  locked: boolean;
  onSave: (w: Workflow) => boolean;
}) {
  const [editing, setEditing] = useState(false),
    [draft, setDraft] = useState<InterfaceSpec>(() => structuredClone(interfaceSpec(workflow)));
  return (
    <div className="interface-studio">
      <div className="interface-toolbar">
        <div>
          <strong>App interface</strong>
          <p>Inputs become forms. Outputs become usable components.</p>
        </div>
        <div>
          <button
            onClick={() => {
              setDraft(structuredClone(interfaceSpec(workflow)));
              setEditing(!editing);
            }}
          >
            {editing ? 'Preview app' : 'Customize interface'}
          </button>
          <a href={`/app/${encodeURIComponent(workflow.id)}`} target="_blank" rel="noreferrer">
            Open app ↗
          </a>
        </div>
      </div>
      {editing ? (
        <form
          className="interface-config"
          onSubmit={(e) => {
            e.preventDefault();
            if (onSave({ ...workflow, ui: draft })) setEditing(false);
          }}
        >
          <h2>Design the interface</h2>
          <label>
            App title
            <input
              required
              disabled={locked}
              value={draft.title}
              onChange={(e) => setDraft({ ...draft, title: e.target.value })}
            />
          </label>
          <label>
            App description
            <textarea
              disabled={locked}
              value={draft.description}
              onChange={(e) => setDraft({ ...draft, description: e.target.value })}
            />
          </label>
          <label>
            Action button
            <input
              required
              disabled={locked}
              value={draft.submitLabel}
              onChange={(e) => setDraft({ ...draft, submitLabel: e.target.value })}
            />
          </label>
          <h3>Input fields</h3>
          {draft.fields.map((f, i) => (
            <div className="interface-binding" key={f.key}>
              <code>input.{f.key}</code>
              <label>
                Field label
                <input
                  aria-label={`Label for ${f.key}`}
                  required
                  disabled={locked}
                  value={f.label}
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      fields: draft.fields.map((v, j) =>
                        j === i ? { ...v, label: e.target.value } : v,
                      ),
                    })
                  }
                />
              </label>
              <span>{f.widget}</span>
            </div>
          ))}
          <h3>Output components</h3>
          {draft.outputs.map((f, i) => (
            <div className="interface-binding" key={f.key}>
              <code>output.{f.key}</code>
              <label>
                Component label
                <input
                  required
                  disabled={locked}
                  aria-label={`Label for output ${f.key}`}
                  value={f.label}
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      outputs: draft.outputs.map((v, j) =>
                        j === i ? { ...v, label: e.target.value } : v,
                      ),
                    })
                  }
                />
              </label>
              <label>
                Component
                <select
                  disabled={locked}
                  aria-label={`Component for ${f.key}`}
                  value={f.widget}
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      outputs: draft.outputs.map((v, j) =>
                        j === i ? { ...v, widget: e.target.value as typeof f.widget } : v,
                      ),
                    })
                  }
                >
                  {['text', 'json', 'table', 'meeting', 'tasks', 'metric'].map((w) => (
                    <option key={w}>{w}</option>
                  ))}
                </select>
              </label>
            </div>
          ))}
          <p>
            Field types follow the input schema. Advanced bindings and linked app actions can be
            edited in Structure.
          </p>
          <button disabled={locked} className="primary">
            Save interface
          </button>
        </form>
      ) : (
        <WorkflowApp key={`${workflow.id}:${workflow.version}`} workflow={workflow} embedded />
      )}
    </div>
  );
}
