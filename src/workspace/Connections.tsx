import { useEffect, useState } from 'react';
import { Plus, Plug, Database, Save, Play } from 'lucide-react';
import type { StudioConnection, RunMode } from './types';
import { initialConnections } from './samples';
export async function post(path: string, data: unknown, signal?: AbortSignal) {
  const r = await fetch(`/api/studio/${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Studio-Client': 'workspace' },
    body: JSON.stringify(data),
    signal,
  });
  const result = await r.json();
  if (!r.ok) throw new Error(result.error || `Request failed (${r.status})`);
  return result;
}
export function Connections({
  connections,
  onRefresh,
  provider,
}: {
  connections: (StudioConnection & { problem?: string | null })[];
  onRefresh: () => Promise<void>;
  provider: { configured: boolean; model: string | null };
}) {
  const [id, setId] = useState(connections[0]?.id ?? ''),
    [draft, setDraft] = useState<StudioConnection | null>(null),
    [error, setError] = useState(''),
    [notice, setNotice] = useState(''),
    [busy, setBusy] = useState(false),
    [input, setInput] = useState('{}'),
    [mode, setMode] = useState<RunMode>('demo'),
    [result, setResult] = useState<any>(null);
  useEffect(() => {
    if (!id && connections.length) {
      setId(connections[0].id);
      return;
    }
    const c = connections.find((c) => c.id === id);
    if (c) {
      const { problem, ...clean } = c;
      setDraft(clean);
      setResult(null);
      setInput(c.transport === 'sqlite' ? JSON.stringify({ params: [] }) : '{}');
    }
  }, [connections, id]);
  if (!draft) return <p>Loading connections…</p>;
  const change = (key: keyof StudioConnection, value: any) => setDraft({ ...draft, [key]: value });
  return (
    <section className="connections-page">
      <div className="connection-intro">
        <h1>Connections</h1>
        <p>Give agents access to knowledge, memory, tools, and destinations.</p>
        <div className="provider-config">
          <strong>Model provider</strong>
          <span className={provider.configured ? 'healthy' : 'muted'}>
            {provider.configured ? provider.model : 'Not configured'}
          </span>
          <p>
            Set <code>OPENAI_API_KEY</code> and <code>OPENAI_MODEL</code> in <code>.env.local</code>
            , then restart the local server. Credentials stay on the server.
          </p>
        </div>
      </div>
      <div className="connection-layout">
        <nav aria-label="Connection library">
          {connections.map((c) => (
            <button
              key={c.id}
              className={id === c.id ? 'selected' : ''}
              onClick={() => {
                setId(c.id);
                setError('');
                setNotice('');
              }}
            >
              {c.transport === 'sqlite' ? <Database size={16} /> : <Plug size={16} />}
              <span>
                <strong>{c.name}</strong>
                <small>{c.problem ? 'Needs setup' : 'Configured · not yet verified'}</small>
              </span>
            </button>
          ))}
          <button
            onClick={() => {
              const c = {
                ...structuredClone(initialConnections[4]),
                id: `connection_${Date.now()}`,
                name: 'New connection',
                category: 'api' as const,
                authEnv: '',
              };
              setId(c.id);
              setDraft(c);
              setResult(null);
            }}
          >
            <Plus size={15} />
            New connection
          </button>
        </nav>
        <div className="connection-form">
          <h2>{draft.name}</h2>
          <p className="muted">
            Configure one named operation. Workflow blocks reference its ID and bind their data to
            its input contract.
          </p>
          {error && (
            <p className="workspace-error" role="alert">
              {error}
            </p>
          )}
          {notice && (
            <p className="workspace-notice" role="status">
              {notice}
            </p>
          )}
          <div className="form-pair">
            <label>
              Name
              <input value={draft.name} onChange={(e) => change('name', e.target.value)} />
            </label>
            <label>
              Connection ID
              <input value={draft.id} readOnly />
            </label>
          </div>
          <div className="form-pair">
            <label>
              System
              <select value={draft.category} onChange={(e) => change('category', e.target.value)}>
                {['api', 'mcp', 'database', 'erp', 'cloud'].map((x) => (
                  <option key={x} value={x}>
                    {x.toUpperCase()}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Transport
              <select value={draft.transport} onChange={(e) => change('transport', e.target.value)}>
                <option value="http">HTTP JSON API</option>
                <option value="mcp">MCP · Streamable HTTP</option>
                <option value="sqlite">SQLite · local memory</option>
              </select>
            </label>
          </div>
          {draft.transport === 'sqlite' ? (
            <>
              <label>
                Database file
                <input
                  placeholder="agent-memory.sqlite"
                  value={draft.database}
                  onChange={(e) => change('database', e.target.value)}
                />
              </label>
              <label>
                Prepared SQL
                <textarea
                  value={draft.sql}
                  onChange={(e) => change('sql', e.target.value)}
                  rows={3}
                />
              </label>
              <p className="muted">
                Files live in the local studio data directory. Bind SQL parameters with{' '}
                <code>{'{"params": [...]}'}</code>. The built-in <code>memory</code> table stores
                content and creation time.
              </p>
            </>
          ) : (
            <>
              <label>
                Endpoint
                <input
                  type="url"
                  placeholder="https://your-service.example/api"
                  value={draft.endpoint}
                  onChange={(e) => change('endpoint', e.target.value)}
                />
              </label>
              <div className="form-pair">
                {draft.transport === 'mcp' ? (
                  <label>
                    MCP tool name
                    <input value={draft.tool} onChange={(e) => change('tool', e.target.value)} />
                  </label>
                ) : (
                  <label>
                    Method
                    <select value={draft.method} onChange={(e) => change('method', e.target.value)}>
                      {['GET', 'POST', 'PUT', 'PATCH', 'DELETE'].map((x) => (
                        <option key={x}>{x}</option>
                      ))}
                    </select>
                  </label>
                )}
                <label>
                  Bearer token environment variable
                  <input
                    placeholder="SERVICE_API_TOKEN"
                    value={draft.authEnv}
                    onChange={(e) => change('authEnv', e.target.value)}
                  />
                </label>
              </div>
            </>
          )}
          <label className="checkbox-label">
            <input
              type="checkbox"
              checked={draft.enabled}
              onChange={(e) => change('enabled', e.target.checked)}
            />
            Enable this connection for live runs
          </label>
          <label className="checkbox-label">
            <input
              type="checkbox"
              checked={draft.allowWrites}
              onChange={(e) => change('allowWrites', e.target.checked)}
            />
            Allow external actions, database writes, or MCP tool calls
          </label>
          <details>
            <summary>Input contract, output contract, and demo data</summary>
            {(['inputSchema', 'outputSchema', 'sampleOutput'] as const).map((key) => (
              <JsonField
                key={`${draft.id}_${key}`}
                label={key}
                value={draft[key]}
                onSave={(value) => change(key, value)}
              />
            ))}
          </details>
          <button
            className="primary"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              setError('');
              try {
                await post('connections', draft);
                await onRefresh();
                setNotice('Connection saved. Run a test call to verify it.');
              } catch (e) {
                setError((e as Error).message);
              } finally {
                setBusy(false);
              }
            }}
          >
            <Save size={14} />
            Save connection
          </button>
          <div className="connection-test">
            <h3>Try this operation</h3>
            <p className="muted">Uses the saved connection. Live mode makes the configured call.</p>
            <label>
              Input JSON
              <textarea
                aria-label="Connection test input"
                value={input}
                onChange={(e) => setInput(e.target.value)}
                rows={3}
              />
            </label>
            <div className="workspace-actions">
              <select
                aria-label="Connection test mode"
                value={mode}
                onChange={(e) => setMode(e.target.value as RunMode)}
              >
                <option value="demo">Demo · fixture only</option>
                <option value="live">Live · execute call</option>
              </select>
              <button
                disabled={busy}
                onClick={async () => {
                  setBusy(true);
                  setError('');
                  try {
                    setResult(
                      await post('connection/run', {
                        id: draft.id,
                        input: JSON.parse(input),
                        mode,
                      }),
                    );
                  } catch (e) {
                    setError((e as Error).message);
                  } finally {
                    setBusy(false);
                  }
                }}
              >
                <Play size={14} />
                Run connection
              </button>
            </div>
            {result && <pre>{JSON.stringify(result, null, 2)}</pre>}
          </div>
        </div>
      </div>
    </section>
  );
}
export function JsonField({
  label,
  value,
  onSave,
}: {
  label: string;
  value: unknown;
  onSave: (value: any) => void;
}) {
  const [text, setText] = useState(JSON.stringify(value, null, 2)),
    [error, setError] = useState('');
  useEffect(() => setText(JSON.stringify(value, null, 2)), [value]);
  return (
    <div className="json-field">
      <label>
        {label}
        <textarea
          value={text}
          rows={5}
          spellCheck={false}
          onChange={(e) => setText(e.target.value)}
        />
      </label>
      <button
        className="text-button"
        onClick={() => {
          try {
            onSave(JSON.parse(text));
            setError('');
          } catch (e) {
            setError((e as Error).message);
          }
        }}
      >
        Update {label}
      </button>
      {error && (
        <span role="alert" className="workspace-error">
          {error}
        </span>
      )}
    </div>
  );
}
